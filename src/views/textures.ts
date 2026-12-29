import {
  glbTextureInfo,
  listIdeModels,
  textureBrowser,
  textureThumbnail,
} from "../lib/api";
import type { ViewContext } from "../lib/context";
import type { IdeModelRow, TextureEntry } from "../lib/types";
import { formatNumber, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";

const PAGE_SIZE = 24;

export function renderTextures(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Inspeksi tekstur dari TXD (hasil Phase 2)");

  let txdEntry = "";
  let query = "";
  let offset = 0;
  let items: TextureEntry[] = [];
  let total = 0;
  const thumbs = new Map<string, string>();

  const txdInput = el("input", {
    class: "input mono",
    type: "text",
    placeholder: "Nama TXD di arsip, contoh: bistro.txd",
    spellcheck: "false",
    autocomplete: "off",
  });
  const modelSelect = el("select", {
    class: "select",
    "aria-label": "Pilih model IDE",
    onchange: (event: Event) => {
      const v = (event.target as HTMLSelectElement).value;
      if (v) {
        txdEntry = v;
        txdInput.value = v;
        offset = 0;
        void load();
      }
    },
  });
  const searchInput = el("input", {
    class: "input",
    type: "search",
    placeholder: "Cari nama tekstur…",
    "aria-label": "Cari tekstur",
  });
  let searchTimer = 0;
  searchInput.addEventListener("input", () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      query = searchInput.value;
      offset = 0;
      void load();
    }, 200);
  });

  const gridHost = el("div", { class: "tex-grid" });
  const infoBar = el("div", { class: "result-bar" });
  const pagerHost = el("div", { class: "form-actions" });

  const root = el(
    "div",
    { class: "view" },
    el(
      "section",
      { class: "panel" },
      el(
        "div",
        { class: "panel-head" },
        icon("layers", 15),
        el("h2", { class: "panel-title", text: "Texture Browser" }),
        el("span", { class: "phase-chip" }, el("span", { class: "phase-dot" }), "READ-ONLY"),
      ),
      el(
        "div",
        { class: "panel-body stack" },
        el(
          "div",
          { class: "form-row" },
          el("div", { class: "form-label", text: "TXD entry" }),
          el("div", { class: "form-inline" }, txdInput, el("button", {
            class: "btn btn--accent",
            type: "button",
            onclick: () => {
              txdEntry = txdInput.value.trim();
              offset = 0;
              void load();
            },
          }, icon("search", 14), el("span", { text: "Muat" }))),
        ),
        el(
          "div",
          { class: "form-row" },
          el("div", { class: "form-label", text: "Dari model IDE (TXS)" }),
          modelSelect,
        ),
        el("div", { class: "toolbar toolbar--single" }, searchInput),
        infoBar,
        gridHost,
        pagerHost,
      ),
    ),
  );
  replace(container, root);

  async function loadIdeOptions(): Promise<void> {
    try {
      const page = await listIdeModels({ limit: 200 });
      const seen = new Set<string>();
      const options: HTMLElement[] = [el("option", { value: "", text: "— pilih model —" })];
      for (const m of page.items as IdeModelRow[]) {
        const txd = m.txdName ? `${m.txdName.toLowerCase()}.txd` : "";
        if (!txd || seen.has(txd)) {
          continue;
        }
        seen.add(txd);
        options.push(el("option", { value: txd, text: `#${m.modelId} ${m.modelName} → ${txd}` }));
      }
      replace(modelSelect, ...options);
    } catch {
      replace(modelSelect, el("option", { value: "", text: "IDE belum diimpor" }));
    }
  }

  async function load(): Promise<void> {
    if (!txdEntry) {
      replace(gridHost, el("div", { class: "empty-state" }, el("div", { class: "empty-title", text: "Pilih TXD" }), el("div", { class: "empty-text", text: "Masukkan nama TXD atau pilih model IDE." })));
      replace(infoBar);
      replace(pagerHost);
      return;
    }
    try {
      const page = await textureBrowser(txdEntry, query, PAGE_SIZE, offset);
      items = page.items;
      total = page.total;
      renderGrid();
    } catch (error) {
      replace(
        gridHost,
        el(
          "div",
          { class: "notice notice--danger" },
          icon("alert", 16),
          el("div", {}, el("div", { class: "notice-title", text: "Gagal memuat tekstur" }), el("div", { class: "notice-text", text: error instanceof Error ? error.message : String(error) })),
        ),
      );
    }
  }

  function renderGrid(): void {
    const from = total === 0 ? 0 : offset + 1;
    const to = Math.min(offset + items.length, total);
    replace(
      infoBar,
      el("span", {}, `${txdEntry} · `, el("strong", { text: `${formatNumber(from)}–${formatNumber(to)}` }), ` dari `, el("strong", { text: formatNumber(total) }), " raster"),
    );

    const cards = items.map((item) => {
      const key = `${txdEntry}|${item.name}`;
      const cached = thumbs.get(key);
      const img = cached
        ? el("img", { class: "tex-thumb tex-thumb--lg", src: cached, alt: item.name })
        : el("div", { class: "tex-thumb tex-thumb--lg tex-thumb--empty", text: "memuat…" });

      const card = el(
        "div",
        { class: "tex-card tex-card--lg" },
        img,
        el("div", { class: "tex-name", text: item.name }),
        el("div", { class: "tex-meta", text: `${item.width}×${item.height} · ${item.d3dFormat}` }),
        el("div", { class: "tex-meta", text: `${item.status}${item.hasAlphaHint ? " · alpha" : ""} · mip ${item.levels} · ${item.decoderStatus}` }),
        el("div", { class: "tex-meta", text: `${item.txdName}${item.maskName ? ` · mask ${item.maskName}` : ""} · ${item.dataSize} B` }),
      );

      if (!cached) {
        void textureThumbnail(txdEntry, item.name)
          .then((data) => {
            if (data) {
              thumbs.set(key, data);
              if (item.name && img.isConnected) {
                const replacement = el("img", { class: "tex-thumb tex-thumb--lg", src: data, alt: item.name });
                img.replaceWith(replacement);
              }
            } else {
              img.textContent = "n/a";
            }
          })
          .catch(() => {
            img.textContent = "n/a";
          });
      }
      return card;
    });

    replace(
      gridHost,
      cards.length > 0
        ? cards
        : el("div", { class: "empty-state" }, el("div", { class: "empty-title", text: "Tidak ada tekstur cocok" })),
    );

    const page = Math.floor(offset / PAGE_SIZE) + 1;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    replace(
      pagerHost,
      el(
        "div",
        { class: "pager" },
        el(
          "button",
          { class: "pager-btn", type: "button", disabled: offset <= 0, onclick: () => { offset = Math.max(0, offset - PAGE_SIZE); void load(); } },
          icon("chevronLeft", 14),
        ),
        el("span", { class: "pager-info", text: `${page} / ${pages}` }),
        el(
          "button",
          { class: "pager-btn", type: "button", disabled: offset + PAGE_SIZE >= total, onclick: () => { offset += PAGE_SIZE; void load(); } },
          icon("chevronRight", 14),
        ),
      ),
    );
    void truncate;
    void glbTextureInfo;
  }

  void loadIdeOptions();
  void load();
}
