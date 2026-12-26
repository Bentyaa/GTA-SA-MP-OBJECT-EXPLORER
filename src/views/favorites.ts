import { favoritesList, favoritesToggle } from "../lib/api";
import type { ViewContext } from "../lib/context";
import type { FavoriteRow } from "../lib/types";
import { formatNumber, formatTimestamp } from "../lib/format";
import { el, icon, replace } from "../ui/dom";

export function renderFavorites(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Model favorit tersimpan di SQLite lokal");

  const host = el("div", { class: "view" });
  replace(container, host);

  async function load(): Promise<void> {
    try {
      const rows: FavoriteRow[] = await favoritesList();
      const trs = rows.map((row) =>
        el(
          "tr",
          {},
          el("td", { class: "mono", text: row.modelId !== null ? `#${row.modelId}` : "—" }),
          el("td", { class: "cell-name", text: row.label || row.entryName }),
          el("td", { class: "mono", text: row.entryName }),
          el("td", { class: "mono", text: formatTimestamp(row.createdAt) }),
          el(
            "td",
            {},
            el(
              "button",
              {
                class: "btn btn--ghost",
                type: "button",
                onclick: () => {
                  window.location.hash = "#/viewer";
                },
              },
              el("span", { text: "Buka di 3D" }),
            ),
            el(
              "button",
              {
                class: "btn btn--ghost",
                type: "button",
                onclick: () => void remove(row),
              },
              el("span", { text: "Hapus" }),
            ),
          ),
        ),
      );

      replace(
        host,
        el(
          "section",
          { class: "panel" },
          el(
            "div",
            { class: "panel-head" },
            icon("sparkle", 15),
            el("h2", { class: "panel-title", text: "Favorites" }),
            el("span", { class: "panel-hint", text: `${formatNumber(rows.length)} model` }),
          ),
          rows.length === 0
            ? el(
                "div",
                { class: "empty-state" },
                el("div", { class: "empty-icon" }, icon("sparkle", 24)),
                el("div", { class: "empty-title", text: "Belum ada favorit" }),
                el("div", { class: "empty-text", text: "Tandai model dari 3D Explorer untuk menyimpannya di sini." }),
              )
            : el(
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
                      el("th", { text: "Label" }),
                      el("th", { text: "DFF" }),
                      el("th", { text: "Ditambahkan" }),
                      el("th", { text: "Aksi" }),
                    ),
                  ),
                  el("tbody", {}, ...trs),
                ),
              ),
        ),
      );
    } catch (error) {
      replace(
        host,
        el(
          "div",
          { class: "notice notice--danger" },
          icon("alert", 16),
          el("div", {}, el("div", { class: "notice-title", text: "Gagal memuat favorit" }), el("div", { class: "notice-text", text: error instanceof Error ? error.message : String(error) })),
        ),
      );
    }
  }

  async function remove(row: FavoriteRow): Promise<void> {
    await favoritesToggle(row.modelId, row.entryName, row.label);
    await load();
  }

  void load();
}
