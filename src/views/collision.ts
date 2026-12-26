import { decodeColEntry, listImgEntries } from "../lib/api";
import type { ViewContext } from "../lib/context";
import type { ColSummary } from "../lib/types";
import { formatBytes, formatNumber, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";

export function renderCollision(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Inspeksi header COL2/COL3 (body mesh belum didukung)");

  const input = el("input", {
    class: "input mono",
    type: "text",
    placeholder: "Nama entry COL, contoh: veh_mods.col",
    spellcheck: "false",
    autocomplete: "off",
  });
  const listHost = el("div", { class: "col-list" });
  const resultHost = el("div", {});

  const root = el(
    "div",
    { class: "view" },
    el(
      "section",
      { class: "panel" },
      el(
        "div",
        { class: "panel-head" },
        icon("tag", 15),
        el("h2", { class: "panel-title", text: "Collision Explorer" }),
        el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "HEADER ONLY"),
      ),
      el(
        "div",
        { class: "panel-body stack" },
        el(
          "div",
          { class: "form-row" },
          el("div", { class: "form-label", text: "COL entry" }),
          el(
            "div",
            { class: "form-inline" },
            input,
            el(
              "button",
              { class: "btn btn--accent", type: "button", onclick: () => void load(input.value.trim()) },
              icon("search", 14),
              el("span", { text: "Decode" }),
            ),
          ),
        ),
        el(
          "div",
          { class: "notice notice--warning" },
          icon("alert", 16),
          el(
            "div",
            {},
            el("div", { class: "notice-title", text: "Batasan Phase 2 advanced" }),
            el("div", {
              class: "notice-text",
              text:
                "Header COL2/COL3 (nama, ukuran, bbox, sphere) terbaca. Body collision mesh " +
                "(vertex/triangle) belum didukung karena layout compound-nya belum terverifikasi dari data.",
            }),
          ),
        ),
        listHost,
      ),
    ),
    resultHost,
  );
  replace(container, root);

  async function loadEntries(): Promise<void> {
    try {
      const page = await listImgEntries({ query: ".col", limit: 200 });
      const rows = page.items.map((row) =>
        el(
          "button",
          {
            class: "model-row",
            type: "button",
            onclick: () => {
              input.value = row.name;
              void load(row.name);
            },
          },
          el("span", { class: "model-row-main" },
            el("span", { class: "model-row-name", text: row.name }),
            el("span", { class: "model-row-sub" }, el("span", { text: formatBytes(row.sizeBytes) })),
          ),
        ),
      );
      replace(
        listHost,
        el("div", { class: "form-label", text: `COL entries (${formatNumber(page.total)})` }),
        rows.length > 0
          ? el("div", { class: "model-list model-list--tall" }, ...rows)
          : el("div", { class: "empty-state" }, el("div", { class: "empty-title", text: "Belum ada entry COL" }), el("div", { class: "empty-text", text: "Scan IMG dulu di Asset Importer." })),
      );
    } catch (error) {
      replace(listHost, el("div", { class: "notice notice--danger" }, icon("alert", 16), el("div", { class: "notice-text", text: error instanceof Error ? error.message : String(error) })));
    }
  }

  async function load(name: string): Promise<void> {
    if (!name) {
      return;
    }
    try {
      const summary: ColSummary = await decodeColEntry(name);
      const rows = summary.entries.slice(0, 60).map((m) =>
        el(
          "tr",
          {},
          el("td", {}, el("span", { class: "cat-chip", text: m.magic })),
          el("td", { class: "cell-name", text: m.name }),
          el("td", { class: "mono", text: m.bboxMin.map((v) => v.toFixed(2)).join(", ") }),
          el("td", { class: "mono", text: m.bboxMax.map((v) => v.toFixed(2)).join(", ") }),
          el("td", { class: "mono", text: `r=${m.boundingSphere[3].toFixed(3)}` }),
          el("td", { class: "mono", text: formatBytes(m.bodyBytes) }),
          el("td", {}, el("span", { class: m.bodySupported ? "cat-chip" : "cat-chip cat-chip--warn", text: m.bodySupported ? "ok" : "body belum didukung" })),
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
            el("h2", { class: "panel-title", text: `COL ${summary.entryName}` }),
            el("span", { class: "panel-hint", text: `${summary.magic} · ${formatNumber(summary.models)} model` }),
          ),
          el(
            "div",
            { class: "table-wrap table-wrap--short" },
            el(
              "table",
              { class: "data-table" },
              el("thead", {}, el("tr", {}, el("th", { text: "Format" }), el("th", { text: "Nama" }), el("th", { text: "BBox min" }), el("th", { text: "BBox max" }), el("th", { text: "Sphere" }), el("th", { text: "Body" }), el("th", { text: "Status" }))),
              el("tbody", {}, ...rows),
            ),
          ),
        ),
      );
    } catch (error) {
      replace(
        resultHost,
        el(
          "div",
          { class: "notice notice--danger" },
          icon("alert", 16),
          el("div", {}, el("div", { class: "notice-title", text: "Gagal decode COL" }), el("div", { class: "notice-text", text: error instanceof Error ? error.message : String(error) })),
        ),
      );
    }
  }

  void truncate;
  void loadEntries();
}
