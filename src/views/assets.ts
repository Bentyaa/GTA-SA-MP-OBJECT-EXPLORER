import {
  assetOverview,
  cancelImport,
  importIdeFile,
  listIdeModels,
  listImgEntries,
  probeImgEntry,
  scanImgArchive,
} from "../lib/api";
import { mountDecoderPanel } from "./decoder";
import type { ViewContext } from "../lib/context";
import type {
  AssetOverview,
  IdeModelRow,
  ImgEntryRow,
  RwProbe,
  ScanRun,
} from "../lib/types";
import { formatBytes, formatNumber, formatTimestamp, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";

type Tab = "img" | "ide";

interface AssetsState {
  overview: AssetOverview | null;
  tab: Tab;
  imgQuery: string;
  ideQuery: string;
  imgPage: ImgEntryRow[];
  imgTotal: number;
  idePage: IdeModelRow[];
  ideTotal: number;
  busy: boolean;
  error: string | null;
  notice: string | null;
  probe: RwProbe | null;
  probeLabel: string;
}

const PAGE_SIZE = 50;

export function renderAssets(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Scan arsip IMG & impor metadata IDE");

  const state: AssetsState = {
    overview: null,
    tab: "img",
    imgQuery: "",
    ideQuery: "",
    imgPage: [],
    imgTotal: 0,
    idePage: [],
    ideTotal: 0,
    busy: false,
    error: null,
    notice: null,
    probe: null,
    probeLabel: "",
  };

  const root = el("div", { class: "view" });
  replace(container, root);

  const imgPathInput = el("input", {
    class: "input mono",
    type: "text",
    placeholder: "Contoh: D:\\GTA\\...\\models\\gta3.img",
    spellcheck: "false",
    autocomplete: "off",
  });
  const idePathInput = el("input", {
    class: "input mono",
    type: "text",
    placeholder: "Contoh: D:\\GTA\\...\\data\\default.ide",
    spellcheck: "false",
    autocomplete: "off",
  });

  const scanButton = el(
    "button",
    { class: "btn btn--accent", type: "button", onclick: () => void runImgScan() },
    icon("search", 15),
    el("span", { text: "Scan IMG" }),
  );
  const importButton = el(
    "button",
    { class: "btn btn--accent", type: "button", onclick: () => void runIdeImport() },
    icon("layers", 15),
    el("span", { text: "Impor IDE" }),
  );
  const cancelButton = el(
    "button",
    { class: "btn", type: "button", disabled: true, onclick: () => void requestCancel() },
    icon("close", 15),
    el("span", { text: "Batalkan" }),
  );

  const banner = el("div", {});
  const cards = el("div", { class: "grid-cards" });
  const decoderHost = el("div", {});
  const historyHost = el("div", {});
  const tableHost = el("div", {});
  const logHost = el("div", {});
  const probeHost = el("div", {});

  const scanPanel = el(
    "section",
    { class: "panel" },
    el(
      "div",
      { class: "panel-head" },
      icon("database", 15),
      el("h2", { class: "panel-title", text: "IMG Archive Scanner" }),
      el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "READ-ONLY"),
    ),
    el(
      "div",
      { class: "panel-body stack" },
      el(
        "div",
        { class: "form-row" },
        el("div", { class: "form-label", text: "Path arsip IMG (gta3.img)" }),
        el("div", { class: "form-inline" }, imgPathInput, scanButton),
      ),
      el(
        "div",
        { class: "form-row" },
        el("div", { class: "form-label", text: "Path file IDE (default.ide)" }),
        el("div", { class: "form-inline" }, idePathInput, importButton),
      ),
      el(
        "div",
        { class: "notice notice--info" },
        icon("info", 16),
        el(
          "div",
          {},
          el("div", { class: "notice-title", text: "Arsip tidak pernah diubah" }),
          el("div", {
            class: "notice-text",
            text:
              "Scanner hanya membaca header dan direktori (32 byte per entry) secara streaming. " +
              "Isi arsip tidak diekstrak, dan file dibuka read-only.",
          }),
        ),
      ),
      el("div", { class: "form-actions" }, cancelButton),
    ),
  );

  replace(
    root,
    banner,
    scanPanel,
    cards,
    decoderHost,
    historyHost,
    tableHost,
    probeHost,
    logHost,
  );
  const decoder = mountDecoderPanel(decoderHost);
  void decoder;

  // ------------------------------------------------------------ helpers
  function setBusy(busy: boolean): void {
    state.busy = busy;
    scanButton.disabled = busy;
    importButton.disabled = busy;
    cancelButton.disabled = !busy;
    ctx.setBusy(busy);
  }

  function showBanner(kind: "ok" | "danger" | "info", title: string, text: string): void {
    const variant = kind === "danger" ? "danger" : kind === "ok" ? "info" : "info";
    replace(
      banner,
      el(
        "div",
        { class: `notice notice--${variant}` },
        icon(kind === "danger" ? "alert" : "info", 16),
        el(
          "div",
          {},
          el("div", { class: "notice-title", text: title }),
          el("div", { class: "notice-text", text }),
        ),
      ),
    );
  }

  function clearBanner(): void {
    replace(banner);
  }

  function statCard(label: string, value: string, hint: string, accent = false): HTMLElement {
    return el(
      "div",
      { class: "card" },
      el("div", { class: "card-label" }, el("span", { text: label })),
      el("div", { class: accent ? "card-value card-value--accent" : "card-value", text: value }),
      el("div", { class: "card-hint", text: hint }),
    );
  }

  function renderCards(overview: AssetOverview): void {
    const ratio = (resolved: number, total: number): string =>
      total === 0 ? "0 / 0" : `${formatNumber(resolved)} / ${formatNumber(total)}`;
    replace(
      cards,
      statCard("IMG Entries", formatNumber(overview.imgEntries), `${formatNumber(overview.imgSources)} arsip`, true),
      statCard("IDE Models", formatNumber(overview.ideModels), `${formatNumber(overview.ideSources)} file IDE`),
      statCard(
        "DFF Resolved",
        ratio(overview.dffResolved, overview.dffTotal),
        `duplikat IMG: ${formatNumber(overview.imgDuplicates)}`,
      ),
      statCard(
        "TXD Resolved",
        ratio(overview.txdResolved, overview.txdTotal),
        `out-of-bounds: ${formatNumber(overview.imgEntriesOutOfBounds)}`,
      ),
      statCard(
        "COL Resolved",
        ratio(overview.colResolved, overview.colTotal),
        `duplikat IDE: ${formatNumber(overview.ideDuplicates)}`,
      ),
    );
  }

  function statusChip(status: string): HTMLElement {
    const tone =
      status === "completed" ? "ok" : status === "running" ? "warn" : "error";
    return el("span", { class: `status-badge status-badge--${tone}`, text: status });
  }

  function renderHistory(overview: AssetOverview): void {
    if (overview.scans.length === 0) {
      replace(
        historyHost,
        el(
          "section",
          { class: "panel" },
          el(
            "div",
            { class: "panel-head" },
            icon("refresh", 15),
            el("h2", { class: "panel-title", text: "Scan History" }),
          ),
          el(
            "div",
            { class: "empty-state" },
            el("div", { class: "empty-icon" }, icon("database", 24)),
            el("div", { class: "empty-title", text: "Belum ada scan atau impor" }),
            el("div", {
              class: "empty-text",
              text: "Masukkan path arsip IMG atau file IDE di atas untuk memulai.",
            }),
          ),
        ),
      );
      return;
    }

    const rows = overview.scans.map((run: ScanRun) =>
      el(
        "tr",
        {},
        el("td", { class: "mono", text: `#${run.id}` }),
        el("td", {}, el("span", { class: "cat-chip", text: run.kind })),
        el("td", {}, statusChip(run.status)),
        el("td", { class: "cell-truncate", text: truncate(run.sourcePath, 52) }),
        el("td", { class: "mono", text: formatNumber(run.entriesSeen) }),
        el("td", { class: "mono", text: formatNumber(run.entriesAccepted) }),
        el("td", { class: "mono", text: formatNumber(run.entriesSkipped) }),
        el("td", { class: "mono", text: `${formatNumber(run.durationMs)} ms` }),
        el("td", { class: "mono", text: formatTimestamp(run.startedAt) }),
        el("td", { class: "cell-truncate", text: run.error || "—" }),
      ),
    );

    replace(
      historyHost,
      el(
        "section",
        { class: "panel" },
        el(
          "div",
          { class: "panel-head" },
          icon("refresh", 15),
          el("h2", { class: "panel-title", text: "Scan History" }),
        ),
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
                el("th", { text: "Run" }),
                el("th", { text: "Kind" }),
                el("th", { text: "Status" }),
                el("th", { text: "Source" }),
                el("th", { text: "Seen" }),
                el("th", { text: "Stored" }),
                el("th", { text: "Skipped" }),
                el("th", { text: "Durasi" }),
                el("th", { text: "Mulai" }),
                el("th", { text: "Error" }),
              ),
            ),
            el("tbody", {}, ...rows),
          ),
        ),
      ),
    );
  }

  function renderLogs(overview: AssetOverview): void {
    if (overview.logs.length === 0) {
      replace(logHost);
      return;
    }
    const items = overview.logs.map((log) =>
      el(
        "div",
        { class: "log-row" },
        el("span", { class: `log-level log-level--${log.level}`, text: log.level }),
        el("span", { class: "log-msg", text: log.message }),
      ),
    );
    replace(
      logHost,
      el(
        "section",
        { class: "panel" },
        el(
          "div",
          { class: "panel-head" },
          icon("info", 15),
          el("h2", { class: "panel-title", text: "Import Log" }),
          el("span", { class: "panel-hint", text: `${formatNumber(overview.logs.length)} baris terakhir` }),
        ),
        el("div", { class: "panel-body log-list" }, ...items),
      ),
    );
  }

  function renderProbe(): void {
    if (!state.probe) {
      replace(probeHost);
      return;
    }
    const probe = state.probe;
    const detail =
      probe.kind === "col"
        ? `magic ${probe.colVersion ?? "?"}`
        : probe.chunkType !== null
          ? `chunk 0x${probe.chunkType.toString(16)} · size ${probe.chunkSize} · version 0x${
              (probe.chunkVersion ?? 0).toString(16)
            }`
          : "tidak dikenali";
    replace(
      probeHost,
      el(
        "div",
        { class: "notice notice--violet" },
        icon("sparkle", 16),
        el(
          "div",
          {},
          el("div", { class: "notice-title", text: `Header probe: ${state.probeLabel}` }),
          el("div", { class: "notice-text", text: `${probe.kind} — ${detail}` }),
          el("div", {
            class: "notice-text",
            text: "Probe hanya membaca 16 byte header. Bukan parser geometri/tekstur/collision.",
          }),
        ),
      ),
    );
  }

  function renderTable(): void {
    const tabs = el(
      "div",
      { class: "tabs" },
      tabButton("img", `IMG Entries (${formatNumber(state.imgTotal)})`),
      tabButton("ide", `IDE Models (${formatNumber(state.ideTotal)})`),
    );

    if (state.tab === "img") {
      const searchInput = el("input", {
        class: "input",
        type: "search",
        placeholder: "Cari nama file di arsip…",
        value: state.imgQuery,
        "aria-label": "Cari nama entry IMG",
        oninput: (event: Event) => {
          state.imgQuery = (event.target as HTMLInputElement).value;
          void refreshTab();
        },
      });

      const rows = state.imgPage.map((row) =>
        el(
          "tr",
          {
            title: "Klik untuk probe header RenderWare",
            onclick: () => void runProbe(row),
          },
          el("td", { class: "col-id" }, el("span", { class: "id-chip", text: `#${row.indexNo}` })),
          el("td", { class: "cell-name", text: row.name }),
          el("td", {}, el("span", { class: "cat-chip", text: row.extension || "—" })),
          el("td", { class: "mono", text: formatNumber(row.offsetSector) }),
          el("td", { class: "mono", text: formatNumber(row.sizeSector) }),
          el("td", { class: "mono", text: formatBytes(row.sizeBytes) }),
          el(
            "td",
            {},
            row.boundsOk
              ? el("span", { class: "cat-chip", text: "in-bounds" })
              : el("span", { class: "cat-chip cat-chip--warn", text: "out-of-bounds" }),
          ),
          el(
            "td",
            {},
            row.isDuplicate ? el("span", { class: "cat-chip cat-chip--warn", text: "duplikat" }) : "—",
          ),
        ),
      );

      replace(
        tableHost,
        el(
          "section",
          { class: "panel" },
          el(
            "div",
            { class: "panel-head" },
            icon("database", 15),
            el("h2", { class: "panel-title", text: "IMG Directory Entries" }),
          ),
          el("div", { class: "toolbar toolbar--single" }, searchInput),
          el(
            "div",
            { class: "table-wrap" },
            state.imgPage.length === 0
              ? emptyBlock("Belum ada entry IMG", "Jalankan Scan IMG untuk membaca direktori arsip.")
              : el(
                  "table",
                  { class: "data-table" },
                  el(
                    "thead",
                    {},
                    el(
                      "tr",
                      {},
                      el("th", { text: "Index" }),
                      el("th", { text: "Nama" }),
                      el("th", { text: "Ext" }),
                      el("th", { text: "Offset Sector" }),
                      el("th", { text: "Size Sector" }),
                      el("th", { text: "Ukuran" }),
                      el("th", { text: "Bounds" }),
                      el("th", { text: "Duplikat" }),
                    ),
                  ),
                  el("tbody", {}, ...rows),
                ),
          ),
          tabs,
        ),
      );
      return;
    }

    const searchInput = el("input", {
      class: "input",
      type: "search",
      placeholder: "Cari Model ID atau nama model…",
      value: state.ideQuery,
      "aria-label": "Cari model IDE",
      oninput: (event: Event) => {
        state.ideQuery = (event.target as HTMLInputElement).value;
        void refreshTab();
      },
    });

    const rows = state.idePage.map((row) =>
      el(
        "tr",
        {},
        el("td", { class: "col-id" }, el("span", { class: "id-chip", text: `#${row.modelId}` })),
        el("td", { class: "cell-name", text: row.modelName }),
        el("td", {}, el("span", { class: "cat-chip", text: row.section })),
        el("td", { class: "mono", text: row.txdName }),
        el("td", { class: "cell-truncate", text: row.fileName }),
        el("td", { class: "mono", text: row.drawDistance !== null ? String(row.drawDistance) : "—" }),
        el(
          "td",
          {},
          el("div", { class: "asset-flags" },
            el("span", { class: row.dffResolved ? "flag flag--ok" : "flag", text: "DFF" }),
            el("span", { class: row.txdResolved ? "flag flag--ok" : "flag", text: "TXD" }),
            el("span", { class: row.colResolved ? "flag flag--ok" : "flag", text: "COL" }),
          ),
        ),
        el(
          "td",
          {},
          row.isDuplicate ? el("span", { class: "cat-chip cat-chip--warn", text: "ID duplikat" }) : "—",
        ),
      ),
    );

    replace(
      tableHost,
      el(
        "section",
        { class: "panel" },
        el(
          "div",
          { class: "panel-head" },
          icon("layers", 15),
          el("h2", { class: "panel-title", text: "IDE Model Definitions" }),
        ),
        el("div", { class: "toolbar toolbar--single" }, searchInput),
        el(
          "div",
          { class: "table-wrap" },
          state.idePage.length === 0
            ? emptyBlock("Belum ada model IDE", "Impor file IDE untuk membaca definisi model.")
            : el(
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
                    el("th", { text: "Section" }),
                    el("th", { text: "TXD" }),
                    el("th", { text: "File" }),
                    el("th", { text: "Draw Dist" }),
                    el("th", { text: "Aset di IMG" }),
                    el("th", { text: "Duplikat" }),
                  ),
                ),
                el("tbody", {}, ...rows),
              ),
        ),
        tabs,
      ),
    );
  }

  function tabButton(tab: Tab, label: string): HTMLElement {
    const active = state.tab === tab;
    return el(
      "button",
      {
        class: active ? "tab tab--active" : "tab",
        type: "button",
        onclick: () => {
          state.tab = tab;
          renderTable();
        },
      },
      el("span", { text: label }),
    );
  }

  function emptyBlock(title: string, text: string): HTMLElement {
    return el(
      "div",
      { class: "empty-state" },
      el("div", { class: "empty-icon" }, icon("database", 24)),
      el("div", { class: "empty-title", text: title }),
      el("div", { class: "empty-text", text }),
    );
  }

  // ------------------------------------------------------------ data loading
  async function loadOverview(): Promise<void> {
    try {
      const overview = await assetOverview();
      state.overview = overview;
      renderCards(overview);
      renderHistory(overview);
      renderLogs(overview);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Gagal memuat ringkasan aset", message);
    }
  }

  async function refreshTab(): Promise<void> {
    try {
      if (state.tab === "img") {
        const page = await listImgEntries({ query: state.imgQuery, limit: PAGE_SIZE });
        state.imgPage = page.items;
        state.imgTotal = page.total;
      } else {
        const page = await listIdeModels({ query: state.ideQuery, limit: PAGE_SIZE });
        state.idePage = page.items;
        state.ideTotal = page.total;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.error = message;
    }
    renderTable();
  }

  async function runImgScan(): Promise<void> {
    if (state.busy) {
      return;
    }
    clearBanner();
    setBusy(true);
    showBanner("info", "Scanning IMG…", "Membaca header dan direktori arsip secara streaming.");
    try {
      const summary = await scanImgArchive(imgPathInput.value);
      showBanner(
        summary.status === "completed" ? "ok" : "info",
        `Scan ${summary.status}`,
        `${formatNumber(summary.entriesAccepted)} entry tersimpan · ` +
          `${formatNumber(summary.entriesSkipped)} dilewati · ` +
          `${formatNumber(summary.outOfBounds)} out-of-bounds · ` +
          `${formatBytes(summary.bytesTotal)} · ${formatNumber(summary.durationMs)} ms`,
      );
      await loadOverview();
      await refreshTab();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Scan IMG gagal", message);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  }

  async function runIdeImport(): Promise<void> {
    if (state.busy) {
      return;
    }
    clearBanner();
    setBusy(true);
    showBanner("info", "Mengimpor IDE…", "Membaca definisi model dan menghubungkan ke entry IMG.");
    try {
      const summary = await importIdeFile(idePathInput.value);
      showBanner(
        summary.status === "completed" ? "ok" : "info",
        `Impor ${summary.status}`,
        `${formatNumber(summary.modelsImported)} model · ` +
          `${formatNumber(summary.invalidLines)} baris invalid · ` +
          `${formatNumber(summary.duplicateModelIds)} ID duplikat · ` +
          `dff=${formatNumber(summary.dffLinked)} txd=${formatNumber(summary.txdLinked)} col=${formatNumber(summary.colLinked)} · ` +
          `${formatNumber(summary.durationMs)} ms`,
      );
      await loadOverview();
      await refreshTab();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Impor IDE gagal", message);
      await loadOverview();
    } finally {
      setBusy(false);
    }
  }

  async function requestCancel(): Promise<void> {
    try {
      await cancelImport();
      showBanner("info", "Pembatalan diminta", "Scan/impor akan berhenti pada blok berikutnya.");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Gagal membatalkan", message);
    }
  }

  async function runProbe(row: ImgEntryRow): Promise<void> {
    try {
      state.probe = await probeImgEntry(row.sourceId, row.offsetBytes);
      state.probeLabel = row.name;
      renderProbe();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Probe gagal", message);
    }
  }

  void (async () => {
    await loadOverview();
    await refreshTab();
  })();
}
