import { getObject, listCategories, searchObjects } from "../lib/api";
import type { ViewContext } from "../lib/context";
import {
  DEFAULT_PAGE_SIZE,
  type CategoryCount,
  type ObjectRecord,
  type SearchResult,
  type SortKey,
} from "../lib/types";
import { formatModelId, formatNumber, formatTimestamp, truncate } from "../lib/format";
import { el, icon, replace } from "../ui/dom";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "relevance", label: "Relevansi" },
  { value: "model_id_asc", label: "Model ID ↑" },
  { value: "model_id_desc", label: "Model ID ↓" },
  { value: "name_asc", label: "Nama A→Z" },
  { value: "name_desc", label: "Nama Z→A" },
];

interface ExplorerState {
  query: string;
  category: string;
  sort: SortKey;
  offset: number;
  limit: number;
  selectedId: number | null;
  loading: boolean;
  categories: CategoryCount[];
  result: SearchResult | null;
  error: string | null;
}

export function renderObjects(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Cari objek berdasarkan Model ID atau nama");

  const state: ExplorerState = {
    query: "",
    category: "",
    sort: "relevance",
    offset: 0,
    limit: DEFAULT_PAGE_SIZE,
    selectedId: null,
    loading: false,
    categories: [],
    result: null,
    error: null,
  };

  const body = el("div", { class: "view explorer" });
  replace(container, body);

  let searchTimer: number | undefined;

  const searchInput = el("input", {
    class: "input",
    type: "search",
    placeholder: "Cari Model ID atau nama objek…",
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": "Cari Model ID atau nama objek",
    oninput: (event: Event) => {
      state.query = (event.target as HTMLInputElement).value;
      state.offset = 0;
      if (searchTimer !== undefined) {
        window.clearTimeout(searchTimer);
      }
      searchTimer = window.setTimeout(() => void runSearch(), 180);
    },
  });

  const categorySelect = el("select", {
    class: "select",
    "aria-label": "Filter kategori",
    onchange: (event: Event) => {
      state.category = (event.target as HTMLSelectElement).value;
      state.offset = 0;
      void runSearch();
    },
  });

  const sortSelect = el(
    "select",
    {
      class: "select",
      "aria-label": "Urutkan hasil",
      onchange: (event: Event) => {
        state.sort = (event.target as HTMLSelectElement).value as SortKey;
        state.offset = 0;
        void runSearch();
      },
    },
    ...SORT_OPTIONS.map((option) =>
      el("option", { value: option.value, text: option.label }),
    ),
  );

  const toolbar = el(
    "div",
    { class: "toolbar" },
    el(
      "div",
      { class: "search-wrap" },
      icon("search", 15),
      searchInput,
      el("span", { class: "search-hint", text: "ENTER" }),
    ),
    categorySelect,
    sortSelect,
  );

  const resultBar = el("div", { class: "result-bar" });
  const tableWrap = el("div", { class: "table-wrap" });
  const listPanel = el("section", { class: "panel" }, toolbar, resultBar, tableWrap);

  const detailPanel = el("aside", { class: "panel detail-panel" });
  const detailBody = el("div", { class: "panel-body" }, el("div", { class: "detail-empty", text: "Pilih baris untuk melihat detail objek." }));
  const detailHost = el(
    "div",
    { class: "detail-host" },
    el(
      "div",
      { class: "panel-head" },
      icon("info", 15),
      el("h2", { class: "panel-title", text: "Detail Objek" }),
    ),
    detailBody,
  );
  detailPanel.appendChild(detailHost);

  replace(body, listPanel, detailPanel);

  // ------------------------------------------------------------ categories
  async function loadCategories(): Promise<void> {
    try {
      state.categories = await listCategories();
    } catch {
      state.categories = [];
    }
    replace(
      categorySelect,
      el("option", { value: "", text: "Semua kategori" }),
      ...state.categories.map((cat) =>
        el("option", { value: cat.name, text: `${cat.name} (${formatNumber(cat.count)})` }),
      ),
    );
    categorySelect.value = state.category;
  }

  // --------------------------------------------------------------- rendering
  function renderResultBar(result: SearchResult): void {
    const from = result.total === 0 ? 0 : result.offset + 1;
    const to = Math.min(result.offset + result.items.length, result.total);
    const page = Math.floor(result.offset / result.limit) + 1;
    const pages = Math.max(1, Math.ceil(result.total / result.limit));

    const pager = el(
      "div",
      { class: "pager" },
      el(
        "button",
        {
          class: "pager-btn",
          type: "button",
          title: "Halaman sebelumnya",
          disabled: result.offset <= 0,
          onclick: () => {
            state.offset = Math.max(0, state.offset - result.limit);
            void runSearch();
          },
        },
        icon("chevronLeft", 15),
      ),
      el("span", { class: "pager-info", text: `${page} / ${pages}` }),
      el(
        "button",
        {
          class: "pager-btn",
          type: "button",
          title: "Halaman berikutnya",
          disabled: result.offset + result.items.length >= result.total,
          onclick: () => {
            state.offset = state.offset + result.limit;
            void runSearch();
          },
        },
        icon("chevronRight", 15),
      ),
    );

    const text =
      result.total === 0
        ? el("span", {}, "Tidak ada hasil")
        : el(
            "span",
            {},
            "Menampilkan ",
            el("strong", { text: `${formatNumber(from)}–${formatNumber(to)}` }),
            " dari ",
            el("strong", { text: formatNumber(result.total) }),
            " object",
          );

    replace(resultBar, text, pager);
  }

  function renderTable(result: SearchResult): void {
    if (result.items.length === 0) {
      const hasQuery = state.query.trim().length > 0 || state.category.length > 0;
      replace(
        tableWrap,
        el(
          "div",
          { class: "empty-state" },
          el("div", { class: "empty-icon" }, icon(hasQuery ? "search" : "database", 24)),
          el("div", {
            class: "empty-title",
            text: hasQuery ? "Tidak ada objek yang cocok" : "Database objek masih kosong",
          }),
          el("div", {
            class: "empty-text",
            text: hasQuery
              ? "Coba kata kunci lain atau hapus filter kategori."
              : "Tabel objects sudah dibuat tetapi belum berisi data. Impor sumber objek GTA SA asli (Phase 2) untuk mulai mencari.",
          }),
          hasQuery
            ? el("div", { class: "empty-code", text: `query: "${truncate(state.query, 40)}"` })
            : el("div", { class: "empty-code", text: "objects: 0 rows" }),
        ),
      );
      return;
    }

    const rows = result.items.map((item) => {
      const tr = el(
        "tr",
        {
          "aria-selected": state.selectedId === item.modelId ? "true" : "false",
          onclick: () => void selectObject(item.modelId),
        },
        el("td", { class: "col-id" }, el("span", { class: "id-chip", text: formatModelId(item.modelId) })),
        el("td", { class: "cell-name", text: item.name }),
        el(
          "td",
          {},
          item.category
            ? el("span", { class: "cat-chip", text: item.category })
            : el("span", { class: "cat-chip cat-chip--empty", text: "—" }),
        ),
        el("td", { class: "cell-truncate", text: item.definition || "—" }),
        el("td", { class: "cell-truncate", text: item.source || "—" }),
      );
      return tr;
    });

    replace(
      tableWrap,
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
            el("th", { text: "Nama" }),
            el("th", { text: "Kategori" }),
            el("th", { text: "Definition" }),
            el("th", { text: "Source" }),
          ),
        ),
        el("tbody", {}, ...rows),
      ),
    );

    if (state.selectedId !== null) {
      const selected = result.items.find((item) => item.modelId === state.selectedId);
      if (selected) {
        renderDetail(selected);
      }
    }
  }

  function renderDetail(record: ObjectRecord): void {
    replace(
      detailBody,
      el(
        "div",
        { class: "detail-head" },
        el("span", { class: "id-chip", text: formatModelId(record.modelId) }),
        el("h3", { class: "detail-title", text: record.name }),
      ),
      el(
        "dl",
        { class: "detail-grid" },
        detailRow("Model ID", String(record.modelId)),
        detailRow("Nama", record.name || "—"),
        detailRow("Kategori", record.category || "—"),
        detailRow("Definition", record.definition || "—"),
        detailRow("Source", record.source || "—"),
        detailRow("Created", formatTimestamp(record.createdAt)),
        detailRow("Updated", formatTimestamp(record.updatedAt)),
      ),
    );
  }

  function detailRow(label: string, value: string): HTMLElement {
    return el(
      "div",
      { class: "detail-row" },
      el("dt", { text: label }),
      el("dd", { text: value }),
    );
  }

  async function selectObject(modelId: number): Promise<void> {
    state.selectedId = modelId;
    const cached = state.result?.items.find((item) => item.modelId === modelId);
    if (cached) {
      renderDetail(cached);
    } else {
      try {
        const record = await getObject(modelId);
        if (record) {
          renderDetail(record);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        replace(
          detailBody,
          el(
            "div",
            { class: "notice notice--danger" },
            icon("alert", 16),
            el("div", {}, el("div", { class: "notice-title", text: "Gagal memuat detail" }), el("div", { class: "notice-text", text: message })),
          ),
        );
      }
    }
    if (state.result) {
      renderTable(state.result);
    }
  }

  // ------------------------------------------------------------------ search
  async function runSearch(): Promise<void> {
    if (state.loading) {
      return;
    }
    state.loading = true;
    state.error = null;
    ctx.setBusy?.(true);

    replace(
      tableWrap,
      el(
        "table",
        { class: "data-table" },
        el("tbody", {}, ...Array.from({ length: 6 }, () =>
          el(
            "tr",
            { class: "skeleton-row" },
            ...Array.from({ length: 5 }, () => el("td", {}, el("div", { class: "skeleton-bar" }))),
          ),
        )),
      ),
    );

    try {
      const result = await searchObjects({
        query: state.query,
        category: state.category || undefined,
        sort: state.sort,
        limit: state.limit,
        offset: state.offset,
      });
      state.result = result;
      renderResultBar(result);
      renderTable(result);
      if (result.total === 0 && state.query.trim().length > 0) {
        ctx.setStatusBadge?.("0 hasil", "warn");
      }
    } catch (error) {
      state.error = error instanceof Error ? error.message : String(error);
      replace(
        tableWrap,
        el(
          "div",
          { class: "notice notice--danger", style: "margin:16px" },
          icon("alert", 18),
          el(
            "div",
            {},
            el("div", { class: "notice-title", text: "Gagal mencari object" }),
            el("div", { class: "notice-text", text: state.error }),
          ),
        ),
      );
    } finally {
      state.loading = false;
    }
  }

  // ------------------------------------------------------------------- mount
  void (async () => {
    await loadCategories();
    await runSearch();
  })();
}
