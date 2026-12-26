import {
  cancelImport,
  convertEntryToGlb,
  decodeColEntry,
  decodeDffEntry,
  decodeTxdEntry,
  listConversions,
} from "../lib/api";
import type {
  ColSummary,
  ConversionRow,
  DffSummary,
  TxdSummary,
} from "../lib/types";
import { formatBytes, formatNumber, formatTimestamp, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";

export interface DecoderHandle {
  host: HTMLElement;
  refresh(): Promise<void>;
}

/**
 * Decoder/Convert panel: DFF/TXD/COL decode summaries and DFF+TXD -> GLB
 * conversion with cache listing. No 3D viewer is included.
 */
export function createDecoderPanel(): DecoderHandle {
  const entryInput = el("input", {
    class: "input mono",
    type: "text",
    placeholder: "Nama entry di arsip, contoh: bistrobar.dff",
    spellcheck: "false",
    autocomplete: "off",
  });

  const dffButton = el(
    "button",
    { class: "btn btn--accent", type: "button", onclick: () => void runDff() },
    icon("cube", 15),
    el("span", { text: "Decode DFF" }),
  );
  const txdButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void runTxd() },
    icon("layers", 15),
    el("span", { text: "Decode TXD" }),
  );
  const colButton = el(
    "button",
    { class: "btn", type: "button", onclick: () => void runCol() },
    icon("tag", 15),
    el("span", { text: "Decode COL" }),
  );
  const glbButton = el(
    "button",
    { class: "btn btn--accent", type: "button", onclick: () => void runConvert() },
    icon("sparkle", 15),
    el("span", { text: "Convert ke GLB" }),
  );
  const cancelButton = el(
    "button",
    { class: "btn", type: "button", disabled: true, onclick: () => void runCancel() },
    icon("close", 15),
    el("span", { text: "Batalkan" }),
  );

  const banner = el("div", {});
  const resultHost = el("div", {});
  const cacheHost = el("div", {});

  const buttons = [dffButton, txdButton, colButton, glbButton];

  function setBusy(busy: boolean): void {
    for (const b of buttons) {
      b.disabled = busy;
    }
    cancelButton.disabled = !busy;
  }

  function show(kind: "ok" | "danger" | "info", title: string, text: string): void {
    const variant = kind === "danger" ? "danger" : "info";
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

  function clear(): void {
    replace(banner);
  }

  function kv(label: string, value: string): HTMLElement {
    return el(
      "div",
      { class: "detail-row" },
      el("dt", { text: label }),
      el("dd", { text: value }),
    );
  }

  function renderDff(summary: DffSummary): void {
    const rows: HTMLElement[] = [
      kv("Entry", summary.entryName),
      kv("Version", `0x${summary.version.toString(16).toUpperCase()}`),
      kv("Frames", `${formatNumber(summary.frames)}${summary.frameNames.length > 0 ? ` (${truncate(summary.frameNames.slice(0, 4).join(", "), 60)})` : ""}`),
      kv("Geometries", formatNumber(summary.geometries)),
      kv("Atomics", formatNumber(summary.atomics)),
      kv("Vertices", formatNumber(summary.vertices)),
      kv("Triangles", formatNumber(summary.triangles)),
      kv("Materials", formatNumber(summary.materials)),
    ];

    const geomBlocks = summary.geometry.map((g, i) =>
      el(
        "div",
        { class: "panel", style: "margin-top:10px" },
        el(
          "div",
          { class: "panel-head" },
          el("h3", { class: "panel-title", text: `Geometry ${i}` }),
          el("span", { class: "panel-hint", text: `flags 0x${g.flags.toString(16)}` }),
        ),
        el(
          "dl",
          { class: "detail-grid" },
          kv("Vertices", formatNumber(g.vertices)),
          kv("Triangles", formatNumber(g.triangles)),
          kv("Normals", `${formatNumber(g.normals)}${g.hasNormals ? "" : " (tidak ada)"}`),
          kv("Prelit", formatNumber(g.prelit)),
          kv("UV sets", formatNumber(g.uvSets)),
          kv("Materials", formatNumber(g.materials)),
          kv("BBox min", g.bboxMin.map((v) => v.toFixed(3)).join(", ")),
          kv("BBox max", g.bboxMax.map((v) => v.toFixed(3)).join(", ")),
          kv("Sphere", `${g.boundingSphere.slice(0, 3).map((v) => v.toFixed(2)).join(", ")} r=${g.boundingSphere[3].toFixed(3)}`),
          kv("Textures", g.textureNames.length > 0 ? g.textureNames.join(", ") : "—"),
        ),
      ),
    );

    const warns =
      summary.warnings.length > 0
        ? el(
            "div",
            { class: "notice notice--warning", style: "margin-top:10px" },
            icon("alert", 16),
            el("div", {}, el("div", { class: "notice-title", text: "Warnings" }), el("div", { class: "notice-text", text: summary.warnings.join(" · ") })),
          )
        : null;

    replace(
      resultHost,
      el(
        "section",
        { class: "panel" },
        el(
          "div",
          { class: "panel-head" },
          icon("cube", 15),
          el("h2", { class: "panel-title", text: "DFF Decode" }),
        ),
        el("div", { class: "panel-body" }, el("dl", { class: "detail-grid" }, ...rows), warns, ...geomBlocks),
      ),
    );
  }

  function renderTxd(summary: TxdSummary): void {
    const rows = summary.items.map((item) =>
      el(
        "tr",
        {},
        el("td", { class: "cell-name", text: item.name }),
        el("td", { class: "mono", text: `${item.width}×${item.height}` }),
        el("td", { class: "mono", text: item.d3dFormat }),
        el("td", { class: "mono", text: String(item.depth) }),
        el("td", { class: "mono", text: item.status }),
      ),
    );
    replace(
      resultHost,
      el(
        "section",
        { class: "panel" },
        el(
          "div",
          { class: "panel-head" },
          icon("layers", 15),
          el("h2", { class: "panel-title", text: "TXD Decode" }),
          el("span", {
            class: "panel-hint",
            text: `${formatNumber(summary.decodedRasters)} decoded · ${formatNumber(summary.unsupportedRasters)} unsupported`,
          }),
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
              el("tr", {}, el("th", { text: "Texture" }), el("th", { text: "Ukuran" }), el("th", { text: "D3D Format" }), el("th", { text: "Depth" }), el("th", { text: "Status" })),
            ),
            el("tbody", {}, ...rows),
          ),
        ),
      ),
    );
  }

  function renderCol(summary: ColSummary): void {
    const rows = summary.entries.slice(0, 40).map((item) =>
      el(
        "tr",
        {},
        el("td", {}, el("span", { class: "cat-chip", text: item.magic })),
        el("td", { class: "cell-name", text: item.name }),
        el("td", { class: "mono", text: item.bboxMin.map((v) => v.toFixed(2)).join(", ") }),
        el("td", { class: "mono", text: item.bboxMax.map((v) => v.toFixed(2)).join(", ") }),
        el("td", { class: "mono", text: `${formatBytes(item.bodyBytes)}` }),
        el(
          "td",
          {},
          el("span", {
            class: item.bodySupported ? "cat-chip" : "cat-chip cat-chip--warn",
            text: item.bodySupported ? "body ok" : item.bodyStatus,
          }),
        ),
      ),
    );
    replace(
      resultHost,
      el(
        "section",
        { class: "panel" },
        el(
          "div",
          { class: "panel-head" },
          icon("tag", 15),
          el("h2", { class: "panel-title", text: "COL Decode" }),
          el("span", { class: "panel-hint", text: `${formatNumber(summary.models)} model` }),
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
              el("tr", {}, el("th", { text: "Format" }), el("th", { text: "Nama" }), el("th", { text: "BBox min" }), el("th", { text: "BBox max" }), el("th", { text: "Body" }), el("th", { text: "Status" })),
            ),
            el("tbody", {}, ...rows),
          ),
        ),
      ),
    );
  }

  async function runDff(): Promise<void> {
    const name = entryInput.value.trim();
    if (!name) {
      show("danger", "Nama entry kosong", "Masukkan nama file DFF dari arsip.");
      return;
    }
    clear();
    setBusy(true);
    try {
      const summary = await decodeDffEntry(name);
      renderDff(summary);
      show("ok", "DFF ter-decode", `${formatNumber(summary.vertices)} vertex, ${formatNumber(summary.triangles)} triangle, ${formatNumber(summary.materials)} material.`);
    } catch (error) {
      show("danger", "Decode DFF gagal", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function runTxd(): Promise<void> {
    const name = entryInput.value.trim();
    if (!name) {
      show("danger", "Nama entry kosong", "Masukkan nama file TXD dari arsip.");
      return;
    }
    clear();
    setBusy(true);
    try {
      const summary = await decodeTxdEntry(name);
      renderTxd(summary);
      show("ok", "TXD ter-decode", `${formatNumber(summary.decodedRasters)} dari ${formatNumber(summary.rasters)} raster ter-decode.`);
    } catch (error) {
      show("danger", "Decode TXD gagal", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function runCol(): Promise<void> {
    const name = entryInput.value.trim();
    if (!name) {
      show("danger", "Nama entry kosong", "Masukkan nama file COL dari arsip.");
      return;
    }
    clear();
    setBusy(true);
    try {
      const summary = await decodeColEntry(name);
      renderCol(summary);
      const okCount = summary.entries.filter((e) => e.bodySupported).length;
      show("ok", "COL ter-decode", `${formatNumber(summary.models)} entry; body ok ${formatNumber(okCount)}, tidak ter-decode ${formatNumber(summary.models - okCount)} (status per entry di tabel).`);
    } catch (error) {
      show("danger", "Decode COL gagal", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function runConvert(): Promise<void> {
    const name = entryInput.value.trim();
    if (!name) {
      show("danger", "Nama entry kosong", "Masukkan nama file DFF yang akan dikonversi.");
      return;
    }
    clear();
    setBusy(true);
    show("info", "Konversi berjalan", `Membaca ${name}, memparse DFF, mencari TXD, menulis GLB.`);
    try {
      const result = await convertEntryToGlb(name);
      show(
        result.status === "ok" ? "ok" : "info",
        result.status === "ok" ? (result.cached ? "GLB dari cache" : "GLB dibuat") : `Konversi ${result.status}`,
        `${formatNumber(result.vertexCount)} vertex · ${formatNumber(result.triangleCount)} triangle · ` +
          `${formatNumber(result.materialCount)} material · ${formatNumber(result.textureCount)} tekstur (${result.textureStatus}) · ` +
          `${formatBytes(result.glbBytes)} · ${formatNumber(result.durationMs)} ms`,
      );
      if (result.glbPath) {
        replace(
          resultHost,
          el(
            "div",
            { class: "notice notice--info" },
            icon("info", 16),
            el(
              "div",
              {},
              el("div", { class: "notice-title", text: "File GLB" }),
              el("div", { class: "notice-text", text: result.glbPath }),
            ),
          ),
        );
      }
      await refresh();
    } catch (error) {
      show("danger", "Konversi GLB gagal", error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function runCancel(): Promise<void> {
    try {
      await cancelImport();
      show("info", "Pembatalan diminta", "Konversi akan berhenti sebelum memproses entry.");
    } catch (error) {
      show("danger", "Gagal membatalkan", error instanceof Error ? error.message : String(error));
    }
  }

  async function refresh(): Promise<void> {
    try {
      const rows: ConversionRow[] = await listConversions();
      if (rows.length === 0) {
        replace(cacheHost);
        return;
      }
      const trs = rows.slice(0, 30).map((row) =>
        el(
          "tr",
          {},
          el("td", { class: "cell-name", text: row.entryName }),
          el("td", { class: "mono", text: formatNumber(row.vertexCount) }),
          el("td", { class: "mono", text: formatNumber(row.triangleCount) }),
          el("td", { class: "mono", text: formatNumber(row.materialCount) }),
          el("td", { class: "mono", text: formatNumber(row.textureCount) }),
          el("td", { class: "mono", text: formatBytes(row.outputBytes) }),
          el("td", { class: "cell-truncate", text: row.outputPath }),
          el("td", { class: "mono", text: formatTimestamp(row.createdAt) }),
        ),
      );
      replace(
        cacheHost,
        el(
          "section",
          { class: "panel" },
          el(
            "div",
            { class: "panel-head" },
            icon("refresh", 15),
            el("h2", { class: "panel-title", text: "Conversion Cache" }),
            el("span", { class: "panel-hint", text: `${formatNumber(rows.length)} entri` }),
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
                el("tr", {}, el("th", { text: "Entry" }), el("th", { text: "Vertices" }), el("th", { text: "Triangles" }), el("th", { text: "Materials" }), el("th", { text: "Textures" }), el("th", { text: "Size" }), el("th", { text: "Output" }), el("th", { text: "Dibuat" })),
              ),
              el("tbody", {}, ...trs),
            ),
          ),
        ),
      );
    } catch {
      // Cache listing is optional; a failure must not break the panel.
    }
  }

  const panel = el(
    "section",
    { class: "panel" },
    el(
      "div",
      { class: "panel-head" },
      icon("sparkle", 15),
      el("h2", { class: "panel-title", text: "Asset Decoder & GLB Converter" }),
      el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "READ-ONLY"),
    ),
    el(
      "div",
      { class: "panel-body stack" },
      el(
        "div",
        { class: "form-row" },
        el("div", { class: "form-label", text: "Nama entry (mis. bistrobar.dff / bistro.txd / veh_mods.col)" }),
        el("div", { class: "form-inline" }, entryInput),
      ),
      el("div", { class: "form-inline", style: "flex-wrap:wrap;gap:8px" }, dffButton, txdButton, colButton, glbButton, cancelButton),
      banner,
      resultHost,
      cacheHost,
    ),
  );

  const host = el("div", {});
  replace(host, panel);
  void refresh();

  return {
    host,
    refresh,
  };
}

export function mountDecoderPanel(container: HTMLElement): DecoderHandle {
  const handle = createDecoderPanel();
  container.appendChild(handle.host);
  return handle;
}

// Suppress unused import warnings for helpers kept for future decoder rows.
void truncate;
