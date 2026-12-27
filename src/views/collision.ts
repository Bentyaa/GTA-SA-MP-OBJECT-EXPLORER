import { decodeColEntry, listImgEntries } from "../lib/api";
import type { ViewContext } from "../lib/context";
import type { ColSummary } from "../lib/types";
import { formatBytes, formatNumber, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";
import { queueViewerEntry } from "../lib/pending-viewer";

export function renderCollision(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Inspeksi COL — header + body COL2/COL3 (sphere/box/mesh/shadow)");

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
        el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "COL2/COL3 BODY"),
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
          { class: "notice notice--info" },
          icon("info", 16),
          el(
            "div",
            {},
            el("div", { class: "notice-title", text: "Body COL2/COL3 ter-decode" }),
            el("div", {
              class: "notice-text",
              text:
                "Sphere, box, mesh (vertex/face/face group) dan shadow mesh COL3 dibaca dari file; " +
                "COLL v1 dibaca dari layout terdokumentasi (klaim korpus menunggu validasi Windows). " +
                "Entry COL4 berstatus unsupported secara eksplisit, dan body yang rusak " +
                "berstatus malformed dengan alasannya — keduanya tanpa geometri karangan.",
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
      const shown = summary.entries.slice(0, 60);
      const okCount = summary.entries.filter((m) => m.bodyStatus === "ok").length;
      const unsupportedCount = summary.entries.filter((m) =>
        m.bodyStatus.startsWith("unsupported"),
      ).length;
      const malformedCount = summary.entries.filter((m) =>
        m.bodyStatus.startsWith("malformed"),
      ).length;
      const statusChip = (status: string): HTMLElement =>
        el("span", {
          class:
            status === "ok"
              ? "cat-chip"
              : status.startsWith("malformed")
                ? "cat-chip cat-chip--warn"
                : "cat-chip cat-chip--empty",
          text: status,
          title: status,
        });
      const rows = shown.map((m) =>
        el(
          "tr",
          {},
          el("td", {}, el("span", { class: "cat-chip", text: m.magic })),
          el("td", { class: "cell-name", text: m.name || "(tanpa nama)" }),
          el("td", { class: "mono", text: `#${m.modelId}` }),
          el("td", {}, statusChip(m.bodyStatus)),
          el("td", { class: "mono", text: formatNumber(m.vertexCount) }),
          el("td", { class: "mono", text: formatNumber(m.faceCount) }),
          el("td", { class: "mono", text: formatNumber(m.faceGroupCount) }),
          el("td", { class: "mono", text: formatNumber(m.shadowFaceCount) }),
          el("td", { class: "mono", text: formatNumber(m.collisionSpheres) }),
          el("td", { class: "mono", text: formatNumber(m.collisionBoxes) }),
          el("td", { class: "mono", text: formatBytes(m.bodyBytes) }),
          el(
            "td",
            {},
            m.name
              ? el(
                  "button",
                  {
                    class: "btn btn--compact",
                    type: "button",
                    title: `Buka ${m.name}.dff di 3D Viewer (bila DFF ada di arsip)`,
                    onclick: () => {
                      queueViewerEntry(`${m.name}.dff`);
                      ctx.navigate("viewer");
                    },
                  },
                  el("span", { text: "Viewer" }),
                )
              : null,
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
            el("h2", { class: "panel-title", text: `COL ${summary.entryName}` }),
            el("span", {
              class: "panel-hint",
              text:
                `${summary.magic} · ${formatNumber(summary.models)} model · ` +
                `${formatNumber(okCount)} ok · ${formatNumber(unsupportedCount)} unsupported · ` +
                `${formatNumber(malformedCount)} malformed` +
                (summary.entries.length > shown.length
                  ? ` · menampilkan ${formatNumber(shown.length)} pertama`
                  : ""),
            }),
          ),
          summary.warnings.length > 0
            ? el(
                "div",
                { class: "notice notice--warning" },
                icon("alert", 16),
                el(
                  "div",
                  {},
                  ...summary.warnings
                    .slice(0, 4)
                    .map((w) => el("div", { class: "notice-text", text: w })),
                ),
              )
            : null,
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
                  el("th", { text: "Format" }),
                  el("th", { text: "Nama" }),
                  el("th", { text: "Model ID" }),
                  el("th", { text: "Status body" }),
                  el("th", { text: "Vertex" }),
                  el("th", { text: "Face" }),
                  el("th", { text: "Group" }),
                  el("th", { text: "Shadow" }),
                  el("th", { text: "Sphere" }),
                  el("th", { text: "Box" }),
                  el("th", { text: "Body" }),
                  el("th", { text: "" }),
                ),
              ),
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
