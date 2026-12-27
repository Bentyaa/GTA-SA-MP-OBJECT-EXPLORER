import {
  assetOverview,
  backfillColIndex,
  colLinkReport,
  relinkColRelations,
  cancelImport,
  ideDiscover,
  imgDiscover,
  imgScanBatch,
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
  ColLinkReport,
  IdeModelRow,
  ImgDiscovery,
  ImgDiscoveryReport,
  ImgEntryRow,
  ImgScanBatchResult,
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
  const discoveryHost = el("div", {});

  // ------------------------------------------ Phase 6: Discovery IMG (P6-1)
  // Panel ini TIDAK scan otomatis saat dibuka: discovery hanya membaca daftar
  // file; scan + re-impor IDE hanya jalan saat tombol ditekan eksplisit.
  let discovery: ImgDiscovery | null = null;
  const discoverySelected = new Set<string>();
  let discoveryReport: ImgDiscoveryReport | null = null;
  let discoveryBatch: ImgScanBatchResult | null = null;

  const gtaDatInput = el("input", {
    class: "input mono",
    type: "text",
    placeholder: "Contoh: D:\\GTA\\...\\data\\gta.dat",
    "aria-label": "Path gta.dat untuk discovery IMG",
    spellcheck: "false",
    autocomplete: "off",
  });
  const includeSampBox = el("input", { type: "checkbox", "aria-label": "Ikutkan kategori samp" });
  const includeUnrefBox = el("input", {
    type: "checkbox",
    "aria-label": "Ikutkan kategori unreferenced",
  });
  const discoveryDiscoverButton = el(
    "button",
    { class: "btn btn--accent", type: "button", onclick: () => void runImgDiscovery() },
    icon("search", 15),
    el("span", { text: "Discovery IMG" }),
  );
  const discoveryScanButton = el(
    "button",
    {
      class: "btn btn--accent",
      type: "button",
      disabled: true,
      onclick: () => void runImgScanBatch(),
    },
    icon("layers", 15),
    el("span", { text: "Scan terpilih + re-impor IDE" }),
  );

  function buildDiscoveryPanel(): HTMLElement {
    return el(
      "section",
      { class: "panel" },
      el(
        "div",
        { class: "panel-head" },
        icon("database", 15),
        el("h2", { class: "panel-title", text: "Discovery IMG (Phase 6)" }),
        el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "READ-ONLY"),
      ),
      el(
        "div",
        { class: "panel-body stack" },
        el(
          "div",
          { class: "form-row" },
          el("div", { class: "form-label", text: "Path file gta.dat (folder data instalasi GTA SA)" }),
          el("div", { class: "form-inline" }, gtaDatInput, discoveryDiscoverButton),
        ),
        el("div", {
          class: "notice-text",
          text:
            "Discovery hanya membaca daftar arsip IMG dari gta.dat dan folder models — " +
            "tidak ada scan yang berjalan otomatis. Scan arsip terpilih lalu re-impor IDE " +
            "baru terjadi saat tombol di bawah ditekan (urutan IMG dulu ditegakkan backend).",
        }),
        el(
          "div",
          { class: "form-actions" },
          el("label", {}, includeSampBox, el("span", { text: " Ikutkan kategori samp (opt-in)" })),
          el(
            "label",
            {},
            includeUnrefBox,
            el("span", { text: " Ikutkan kategori unreferenced (opt-in)" }),
          ),
          discoveryScanButton,
        ),
        discoveryHost,
      ),
    );
  }

  function staleNotice(
    stale: boolean,
    reason: string,
    categories?: { category: string; stale: boolean; reason: string }[],
  ): HTMLElement | null {
    if (!stale) return null;
    const staleCats = (categories ?? []).filter((c) => c.stale);
    return el(
      "div",
      { class: "notice notice--warning" },
      icon("alert", 16),
      el(
        "div",
        {},
        el("div", { class: "notice-title", text: "Coverage basi (stale)" }),
        el("div", {
          class: "notice-text",
          text:
            (staleCats.length > 0
              ? `Kategori basi: ${staleCats.map((c) => c.category).join(", ")}. `
              : "") +
            (reason || "Data coverage belum mencerminkan arsip/IDE terakhir.") +
            " Kategori hanya bersih bila semua file IDE-nya benar-benar diimpor ulang setelah scan IMG terakhir; batch sebagian tidak membersihkan kategori lain.",
        }),
      ),
    );
  }

  function renderDiscovery(): void {
    if (!discovery) {
      replace(
        discoveryHost,
        el("div", {
          class: "notice notice--info",
          text: "Belum ada hasil discovery. Isi path data\\gta.dat lalu klik Discovery IMG.",
        }),
      );
      return;
    }
    const d = discovery;
    const rows = d.archives.map((a) => {
      const checkbox = el("input", {
        type: "checkbox",
        checked: discoverySelected.has(a.path),
        disabled: !a.exists || state.busy,
        "aria-label": `Pilih ${a.relativePath} untuk di-scan`,
      });
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) discoverySelected.add(a.path);
        else discoverySelected.delete(a.path);
        discoveryScanButton.disabled = state.busy || discoverySelected.size === 0;
      });
      const scanStatus = !a.exists
        ? el("span", { class: "cat-chip cat-chip--warn", text: "tidak ada" })
        : a.scanned
          ? el("span", {
              class: "cat-chip",
              text: `${a.lastScanStatus ?? "sudah di-scan"} · ${formatTimestamp(a.lastScanAt ?? "")}`,
            })
          : a.lastScanStatus
            ? el("span", {
                class: "cat-chip cat-chip--warn",
                text: `scan terakhir ${a.lastScanStatus} (bukan completed)`,
              })
            : el("span", { class: "cat-chip cat-chip--warn", text: "belum di-scan" });
      return el(
        "tr",
        {},
        el("td", {}, checkbox),
        el("td", { class: "cell-name", text: a.relativePath, title: a.path }),
        el("td", {}, el("span", { class: "cat-chip", text: a.declaredBy })),
        el("td", { text: a.exists ? "ada" : "tidak ada" }),
        el("td", { class: "mono", text: a.exists ? formatBytes(a.sizeBytes) : "—" }),
        el("td", {}, scanStatus),
        el("td", {
          class: "mono",
          text: a.entryCount > 0 ? formatNumber(a.entryCount) : "—",
          title: "Entry dari scan completed terakhir",
        }),
      );
    });
    replace(
      discoveryHost,
      el(
        "div",
        { class: "kv" },
        el("dt", { text: "Install root" }),
        el("dd", { class: "mono", text: d.installRoot }),
        el("dt", { text: "Arsip terdeteksi" }),
        el(
          "dd",
          {
            text:
              `${formatNumber(d.archives.length)} arsip · ` +
              `${formatNumber(d.archives.filter((a) => a.exists).length)} ada di disk · ` +
              `${formatNumber(d.archives.filter((a) => a.scanned).length)} sudah di-scan`,
          },
        ),
      ),
      staleNotice(d.coverageStale, d.staleReason, d.staleCategories),
      d.declaredMissing.length > 0
        ? el(
            "div",
            { class: "notice notice--warning" },
            icon("alert", 16),
            el(
              "div",
              {},
              el("div", {
                class: "notice-title",
                text: "IMG dideklarasikan gta.dat tapi tidak ada di disk",
              }),
              el("div", { class: "notice-text", text: d.declaredMissing.join(", ") }),
            ),
          )
        : null,
      el(
        "div",
        { class: "table-wrap table-wrap--short" },
        d.archives.length === 0
          ? emptyBlock("Tidak ada arsip IMG terdeteksi", "Periksa path gta.dat dan folder models.")
          : el(
              "table",
              { class: "data-table" },
              el(
                "thead",
                {},
                el(
                  "tr",
                  {},
                  el("th", { text: "Pilih" }),
                  el("th", { text: "Arsip" }),
                  el("th", { text: "Declared by" }),
                  el("th", { text: "Ada" }),
                  el("th", { text: "Ukuran" }),
                  el("th", { text: "Status scan" }),
                  el("th", { text: "Entry" }),
                ),
              ),
              el("tbody", {}, ...rows),
            ),
      ),
      renderDiscoveryResult(),
    );
  }

  function renderDiscoveryResult(): HTMLElement | null {
    const batch = discoveryBatch;
    const report = discoveryReport;
    if (!batch && !report) return null;
    const blocks: (HTMLElement | null)[] = [];
    if (batch) {
      const scanOk = batch.scans.filter((s) => s.ok).length;
      const ideOk = batch.ideImports.filter((s) => s.ok).length;
      blocks.push(
        el("div", {
          class: "notice notice--info",
          text:
            `Hasil batch: scan IMG ${scanOk}/${batch.scans.length} berhasil · ` +
            `re-impor IDE ${ideOk}/${batch.ideImports.length} berhasil` +
            (batch.stoppedBeforeIde
              ? " · berhenti sebelum re-impor IDE (dibatalkan/gagal di tahap scan)"
              : "") +
            (batch.coverageStale
              ? ` · coverage masih basi (kategori: ${batch.staleCategories
                  .filter((c) => c.stale)
                  .map((c) => c.category)
                  .join(", ")})`
              : ""),
        }),
      );
      const failures = [
        ...batch.scans.filter((s) => !s.ok).map((s) => `IMG ${s.path}: ${s.error ?? "gagal"}`),
        ...batch.ideImports
          .filter((s) => !s.ok)
          .map((s) => `IDE ${s.path}: ${s.error ?? "gagal"}`),
      ];
      if (failures.length > 0) {
        blocks.push(
          el(
            "div",
            { class: "notice notice--warning" },
            icon("alert", 16),
            el(
              "div",
              {},
              el("div", { class: "notice-title", text: "Sebagian gagal" }),
              el("div", { class: "notice-text", text: failures.join(" · ") }),
            ),
          ),
        );
      }
    }
    if (report) {
      blocks.push(staleNotice(report.coverageStale, report.staleReason, report.staleCategories));
      blocks.push(
        el("div", {
          class: "notice-text",
          text:
            `Kategori ikut: ${report.categoriesIncluded.join(", ") || "—"} ` +
            `(samp=${report.includeSamp ? "ya" : "tidak"}, ` +
            `unreferenced=${report.includeUnreferenced ? "ya" : "tidak"}) · ` +
            `definisi terhitung ${formatNumber(report.definitionsIncluded)} ` +
            `(di luar kategori terpilih: ${formatNumber(report.definitionsExcluded)}) · ` +
            `DFF resolved ${formatNumber(report.dffResolved)} / missing ${formatNumber(report.dffMissing)} · ` +
            `TXD resolved ${formatNumber(report.txdResolved)} / missing ${formatNumber(report.txdMissing)}`,
        }),
      );
      if (report.archives.length > 0) {
        blocks.push(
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
                  el("th", { text: "Arsip" }),
                  el("th", { text: "Status scan terakhir" }),
                  el("th", { text: "Entry (completed)" }),
                  el("th", { text: "Entry parsial" }),
                  el("th", { text: "Per ekstensi" }),
                ),
              ),
              el(
                "tbody",
                {},
                ...report.archives.map((a) =>
                  el(
                    "tr",
                    {},
                    el("td", { class: "cell-name", text: a.label || a.path, title: a.path }),
                    el("td", {}, el("span", {
                      class: a.status === "completed" ? "cat-chip" : "cat-chip cat-chip--warn",
                      text: a.status,
                    })),
                    el("td", { class: "mono", text: formatNumber(a.entries) }),
                    el("td", { class: "mono", text: formatNumber(a.partialEntries) }),
                    el("td", {
                      class: "mono",
                      text:
                        Object.entries(a.byExtension)
                          .sort((x, y) => y[1] - x[1])
                          .map(([ext, n]) => `${ext} ${formatNumber(n)}`)
                          .join(" · ") || "—",
                    }),
                  ),
                ),
              ),
            ),
          ),
        );
      }
      blocks.push(
        el("div", {
          class: "notice-text",
          text:
            `Baru ter-resolve: ${formatNumber(report.newlyResolved.length)}` +
            (report.newlyResolved.length > 0
              ? ` (${report.newlyResolved
                  .slice(0, 20)
                  .map((n) => `${n.kind} ${n.name} [${n.ideFile}]`)
                  .join(", ")}${report.newlyResolved.length > 20 ? ", …" : ""})`
              : "") +
            ` · Missing: menampilkan ${formatNumber(report.missing.length)} dari ` +
            `${formatNumber(report.missingTotal)}` +
            (report.missing.length > 0
              ? ` (${report.missing
                  .slice(0, 20)
                  .map((m) => `${m.kind} ${m.name} #${m.modelId} [${m.ideFile}, ${m.classification}]`)
                  .join(", ")}${report.missing.length > 20 ? ", …" : ""})`
              : "") +
            ` · Bentrok nama: menampilkan ${formatNumber(report.nameConflicts.length)} dari ` +
            `${formatNumber(report.nameConflictTotal)}` +
            (report.nameConflicts.length > 0
              ? ` (${report.nameConflicts
                  .slice(0, 20)
                  .map((c) => `${c.name} → pemenang ${c.winnerArchive} (${c.decidingFactor}), kandidat ${c.archives.join("/")}`)
                  .join(", ")}${report.nameConflicts.length > 20 ? ", …" : ""})`
              : ""),
        }),
      );
    }
    return el("div", { class: "stack" }, ...blocks);
  }

  async function runImgDiscovery(): Promise<void> {
    if (state.busy) return;
    const path = gtaDatInput.value.trim();
    if (!path) {
      showBanner("danger", "Discovery IMG gagal", "Isi path gta.dat terlebih dahulu.");
      return;
    }
    clearBanner();
    setBusy(true);
    try {
      discovery = await imgDiscover(path);
      discoverySelected.clear();
      for (const a of discovery.archives) {
        if (a.exists && !a.scanned) discoverySelected.add(a.path);
      }
      discoveryBatch = null;
      discoveryReport = null;
      renderDiscovery();
      showBanner(
        "ok",
        "Discovery IMG selesai (tanpa scan)",
        `${formatNumber(discovery.archives.length)} arsip terdeteksi; ` +
          `${formatNumber(discoverySelected.size)} belum di-scan dipilih otomatis. ` +
          "Periksa pilihan lalu tekan Scan terpilih + re-impor IDE bila siap.",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Discovery IMG gagal", message);
    } finally {
      setBusy(false);
      renderDiscovery();
    }
  }

  async function runImgScanBatch(): Promise<void> {
    if (state.busy || !discovery) return;
    const imgPaths = discovery.archives
      .filter((a) => a.exists && discoverySelected.has(a.path))
      .map((a) => a.path);
    if (imgPaths.length === 0) {
      showBanner("danger", "Belum ada arsip dipilih", "Centang minimal satu arsip IMG yang ada.");
      return;
    }
    const gtaDat = gtaDatInput.value.trim() || discovery.gtaDat;
    clearBanner();
    setBusy(true);
    showBanner(
      "info",
      "Scan IMG + re-impor IDE…",
      "Backend men-scan arsip terpilih dulu, baru re-impor IDE agar link DFF/TXD akurat.",
    );
    try {
      const ide = await ideDiscover(gtaDat);
      const categories = new Set(["map", "core", "gameplay"]);
      if (includeSampBox.checked) categories.add("samp");
      if (includeUnrefBox.checked) categories.add("unreferenced");
      const idePaths = ide.files
        .filter((f) => f.exists && categories.has(f.category))
        .map((f) => f.path);
      discoveryBatch = await imgScanBatch(
        imgPaths,
        idePaths,
        includeSampBox.checked,
        includeUnrefBox.checked,
      );
      discoveryReport = discoveryBatch.report;
      // Segarkan daftar arsip (status scan/entry) tanpa scan ulang.
      try {
        discovery = await imgDiscover(gtaDat);
        discoverySelected.clear();
        for (const a of discovery.archives) {
          if (a.exists && !a.scanned) discoverySelected.add(a.path);
        }
      } catch {
        // daftar lama tetap ditampilkan bila refresh gagal
      }
      renderDiscovery();
      showBanner(
        discoveryBatch.coverageStale ? "info" : "ok",
        "Scan + re-impor selesai",
        `DFF resolved ${formatNumber(discoveryReport.dffResolved)} / missing ` +
          `${formatNumber(discoveryReport.dffMissing)} · TXD resolved ` +
          `${formatNumber(discoveryReport.txdResolved)} / missing ` +
          `${formatNumber(discoveryReport.txdMissing)}` +
          (discoveryBatch.coverageStale ? " · coverage masih basi, lihat peringatan panel" : ""),
      );
      await loadOverview();
      await refreshTab();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Scan terpilih + re-impor IDE gagal", message);
      await loadOverview();
    } finally {
      setBusy(false);
      renderDiscovery();
    }
  }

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


  // ------------------------------------------ Phase 6: Indeks COL (P6-2)
  // Backfill mengisi indeks isi COL dari arsip yang sudah ter-scan (tanpa
  // scan ulang), relink menghitung ulang relasi COL dari indeks (tanpa
  // re-impor IDE). Keduanya hanya jalan saat tombol ditekan eksplisit.
  const colIndexHost = el("div", {});
  let colReport: ColLinkReport | null = null;

  function renderColIndex(): void {
    const blocks: HTMLElement[] = [];
    if (colReport) {
      const r = colReport;
      const reasons = Object.entries(r.unresolvedByReason)
        .map(([k, v]) => `${k} ${formatNumber(v)}`)
        .join(" · ");
      const tiers = Object.entries(r.byResolution)
        .map(([k, v]) => `${k} ${formatNumber(v)}`)
        .join(" · ");
      const classes = Object.entries(r.unresolvedDff.byClass)
        .map(([k, v]) => `${k} ${formatNumber(v)}`)
        .join(" · ");
      const entryStatuses = Object.entries(r.colEntryStatusCounts)
        .map(([k, v]) => `${k} ${formatNumber(v)}`)
        .join(" · ");
      blocks.push(
        el("div", {
          class: "notice-text",
          text:
            `Indeks COL: ${formatNumber(r.indexModels)} model dari ` +
            `${formatNumber(r.colEntriesIndexed)}/${formatNumber(r.colEntriesTotal)} entry .col` +
            `${r.indexEmpty ? " (KOSONG — jalankan backfill)" : ""} · ` +
            `body-valid ${formatNumber(r.indexBodyValidModels)} · header-saja ${formatNumber(r.indexHeaderOnlyModels)} · ` +
            `malformed ${formatNumber(r.indexMalformedModels)} (unsupported ${formatNumber(r.unsupportedIndexedModels)})` +
            `${entryStatuses ? ` · status entry: ${entryStatuses}` : ""} · ` +
            `batas entry COL ${formatNumber(r.colEntryByteLimit / (1024 * 1024))} MiB`,
        }),
        el("div", {
          class: "notice-text",
          text:
            `Link COL (body-valid, header-saja) = (${formatNumber(r.colLinkBodyValid)}, ${formatNumber(r.colLinkHeaderOnly)}) ` +
            `+ malformed ${formatNumber(r.colLinkMalformed)} dari ${formatNumber(r.definitions)} definisi; ` +
            `resolved tersimpan ${formatNumber(r.colResolved)} · baseline Phase 6 ${formatNumber(r.phase6BaselineColLink)} ` +
            `(body-valid ${formatNumber(r.colLinkBodyValidDeltaVsBaseline)}, pasangan ${formatNumber(r.colLinkPairDeltaVsBaseline)})` +
            `${tiers ? ` · tingkat: ${tiers}` : ""}` +
            `${reasons ? ` · unresolved: ${reasons}` : ""}`,
        }),
        el("div", {
          class: "notice-text",
          text:
            `DFF tanpa IDE: ${formatNumber(r.unresolvedDff.total)}` +
            `${classes ? ` (${classes})` : ""} · pemeriksaan opt-in: ${r.unresolvedDff.optInCheck}` +
            ` · konflik tersisa: ${formatNumber(r.conflictTotal)} · selisih header nama-dulu: ${formatNumber(r.headerMismatchTotal)}` +
            ` (ID menunjuk model lain: ${formatNumber(r.idPointsElsewhereTotal)}, nama multi-model: ${formatNumber(r.nameMultipleDistinctTotal)})`,
        }),
      );
      if (r.conflictSample.length > 0) {
        blocks.push(
          el("div", {
            class: "notice-text",
            text:
              "Contoh konflik lama belum ter-relink: " +
              r.conflictSample
                .slice(0, 5)
                .map((c) => `#${c.modelId} ${c.modelName} (${c.ideFile}:${c.lineNo})`)
                .join(", "),
          }),
        );
      }
    } else {
      blocks.push(
        el("div", {
          class: "notice-text",
          text:
            "Belum ada laporan indeks COL pada sesi ini. Backfill aman diulang (idempoten) " +
            "dan tidak mengubah aset GTA; relink hanya menghitung ulang relasi COL di database.",
        }),
      );
    }
    replace(colIndexHost, el("div", { class: "stack" }, ...blocks));
  }

  async function runColIndexAction(action: "backfill" | "relink" | "report"): Promise<void> {
    if (state.busy) return;
    clearBanner();
    setBusy(true);
    try {
      if (action === "backfill") {
        const s = await backfillColIndex();
        showBanner(
          s.colEntriesFailed > 0 ? "info" : "ok",
          "Backfill indeks COL selesai",
          `${formatNumber(s.modelsIndexed)} model terindeks dari ` +
            `${formatNumber(s.colEntriesIndexed)}/${formatNumber(s.colEntriesChecked)} entry .col ` +
            `(body-valid ${formatNumber(s.bodyValidModels)} · header-saja ${formatNumber(s.headerOnlyModels)} · malformed ${formatNumber(s.malformedModels)})` +
            `${s.colEntriesFailed > 0 ? ` · ${formatNumber(s.colEntriesFailed)} entry gagal dibaca (indeks lama dipertahankan)` : ""}` +
            ` · unsupported ${formatNumber(s.unsupportedModels)} · ${formatNumber(s.durationMs)} ms. ` +
            "Lanjut Relink COL atau re-impor IDE agar link COL terhitung dari indeks.",
        );
      } else if (action === "relink") {
        const s = await relinkColRelations();
        showBanner(
          "ok",
          "Relink COL selesai",
          `Link COL resolved (body-valid) ${formatNumber(s.colResolvedBefore)} → ${formatNumber(s.colResolvedAfter)} ` +
            `dari ${formatNumber(s.definitions)} definisi · pasangan (body-valid, header-saja) = ` +
            `(${formatNumber(s.colLinkBodyValid)}, ${formatNumber(s.colLinkHeaderOnly)}) + malformed ${formatNumber(s.colLinkMalformed)} · ` +
            `baseline Phase 6 ${formatNumber(s.phase6BaselineColLink)} (pasangan ${formatNumber(s.colLinkPairDeltaVsBaseline)}) · ` +
            `konflik tersisa ${formatNumber(s.conflicts)} · selisih header ${formatNumber(s.headerMismatch)} · ` +
            `unsupported ${formatNumber(s.unsupported)} · tidak di indeks ${formatNumber(s.notInIndex)}.`,
        );
      }
      colReport = await colLinkReport();
      renderColIndex();
      await loadOverview();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      showBanner("danger", "Indeks COL gagal", message);
    } finally {
      setBusy(false);
    }
  }

  const colIndexPanel = el(
    "section",
    { class: "panel" },
    el(
      "div",
      { class: "panel-head" },
      icon("layers", 15),
      el("h2", { class: "panel-title", text: "Indeks COL & Relasi Aset (Phase 6/7)" }),
      el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "P7-1a"),
    ),
    el(
      "div",
      { class: "panel-body stack" },
      el("div", {
        class: "notice-text",
        text:
          "Collision GTA tergrup di arsip seperti objs.col, jadi link COL dihitung dari indeks " +
          "isi COL, bukan tebakan nama file. P6-3 nama-dulu: nama model yang cocok persis dipakai " +
          "walau header ID berbeda (selisih tercatat); header ID hanya bila nama tidak ketemu. " +
          "P7-1a: resolved hanya body-valid; header-saja dan malformed dilaporkan terpisah sebagai " +
          "pasangan (body-valid, header-saja) terhadap baseline Phase 6.",
      }),
      el(
        "div",
        { class: "form-actions" },
        el(
          "button",
          {
            class: "btn btn--accent",
            type: "button",
            onclick: () => void runColIndexAction("backfill"),
          },
          icon("search", 14),
          el("span", { text: "Backfill indeks COL" }),
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: () => void runColIndexAction("relink"),
          },
          icon("layers", 14),
          el("span", { text: "Relink COL dari indeks" }),
        ),
        el(
          "button",
          {
            class: "btn",
            type: "button",
            onclick: () => void runColIndexAction("report"),
          },
          icon("info", 14),
          el("span", { text: "Laporan link COL" }),
        ),
      ),
      colIndexHost,
    ),
  );
  renderColIndex();

  const discoveryPanel = buildDiscoveryPanel();

  replace(
    root,
    banner,
    scanPanel,
    discoveryPanel,
    colIndexPanel,
    cards,
    decoderHost,
    historyHost,
    tableHost,
    probeHost,
    logHost,
  );
  const decoder = mountDecoderPanel(decoderHost);
  void decoder;
  renderDiscovery();

  // ------------------------------------------------------------ helpers
  function setBusy(busy: boolean): void {
    state.busy = busy;
    scanButton.disabled = busy;
    importButton.disabled = busy;
    discoveryDiscoverButton.disabled = busy;
    discoveryScanButton.disabled = busy || discoverySelected.size === 0;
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
          `dff=${formatNumber(summary.dffLinked)} txd=${formatNumber(summary.txdLinked)} col=${formatNumber(summary.colLinked)} (header-saja ${formatNumber(summary.colHeaderOnly)}, malformed ${formatNumber(summary.colMalformed)}) · ` +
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
