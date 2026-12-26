import { formatBytes, formatNumber } from "../lib/format";
import type { ViewContext } from "../lib/context";
import { el, icon, replace } from "../ui/dom";

function statCard(
  label: string,
  value: string,
  hint: string,
  iconName: Parameters<typeof icon>[0],
  accent = false,
): HTMLElement {
  return el(
    "div",
    { class: "card" },
    el("div", { class: "card-label" }, icon(iconName, 14), el("span", { text: label })),
    el("div", { class: accent ? "card-value card-value--accent" : "card-value", text: value }),
    el("div", { class: "card-hint", text: hint }),
  );
}

function notice(
  variant: "info" | "violet" | "danger",
  title: string,
  text: string,
): HTMLElement {
  const iconName = variant === "danger" ? "alert" : variant === "violet" ? "sparkle" : "info";
  return el(
    `div`,
    { class: `notice notice--${variant}` },
    icon(iconName, 16),
    el(
      "div",
      {},
      el("div", { class: "notice-title", text: title }),
      el("div", { class: "notice-text", text }),
    ),
  );
}

export function renderDashboard(container: HTMLElement, ctx: ViewContext): void {
  ctx.setSubtitle("Ringkasan database objek lokal");
  const body = el("div", { class: "view" });
  replace(container, body);

  if (!ctx.status) {
    replace(
      body,
      notice(
        "danger",
        "Database tidak dapat dibaca",
        ctx.backendError ?? "Status database belum tersedia. Coba muat ulang.",
      ),
    );
    return;
  }

  const status = ctx.status;

  const cards = el(
    "div",
    { class: "grid-cards" },
    statCard("Objects", formatNumber(status.objectCount), "Baris pada tabel objects", "cube", true),
    statCard("Categories", formatNumber(status.categoryCount), "Kategori terisi", "layers"),
    statCard("Schema Version", `v${status.schemaVersion}`, "PRAGMA user_version", "tag"),
    statCard(
      "Database Size",
      formatBytes(status.databaseBytes),
      status.exists ? "File SQLite lokal" : "File belum dibuat",
      "database",
    ),
  );

  const emptyState =
    status.objectCount === 0
      ? el(
          "div",
          { class: "panel" },
          el(
            "div",
            { class: "empty-state" },
            el("div", { class: "empty-icon" }, icon("sparkle", 26)),
            el("div", { class: "empty-title", text: "Database kosong — belum ada objek" }),
            el("div", {
              class: "empty-text",
              text:
                "Skema sudah siap, tetapi belum ada sumber data objek GTA SA yang diimpor. " +
                "Aplikasi ini tidak mengisi data objek palsu; importer data asli dikerjakan di Phase 2.",
            }),
            el("div", { class: "empty-code", text: "objects: 0 rows · migrations: applied" }),
          ),
        )
      : null;

  const infoPanel = el(
    "div",
    { class: "panel" },
    el(
      "div",
      { class: "panel-head" },
      icon("info", 15),
      el("h2", { class: "panel-title", text: "Database Lokal" }),
    ),
    el(
      "div",
      { class: "panel-body" },
      el(
        "dl",
        { class: "kv" },
        el("dt", { text: "Path" }),
        el("dd", { text: status.path }),
        el("dt", { text: "File ada" }),
        el("dd", { text: status.exists ? "ya" : "tidak" }),
        el("dt", { text: "SQLite" }),
        el("dd", { text: status.sqliteVersion }),
        el("dt", { text: "Schema" }),
        el("dd", { text: `v${status.schemaVersion}` }),
        el("dt", { text: "Objects" }),
        el("dd", { text: formatNumber(status.objectCount) }),
        el("dt", { text: "Categories" }),
        el("dd", { text: formatNumber(status.categoryCount) }),
        el("dt", { text: "Ukuran file" }),
        el("dd", {
          text: `${formatBytes(status.databaseBytes)} (${formatNumber(status.databaseBytes)} bytes)`,
        }),
      ),
    ),
  );

  const policyPanel = el(
    "div",
    { class: "panel" },
    el(
      "div",
      { class: "panel-head" },
      icon("search", 15),
      el("h2", { class: "panel-title", text: "Kebijakan Data & Cakupan Phase 1" }),
    ),
    el(
      "div",
      { class: "panel-body" },
      el("div", { class: "stack" },
        notice(
          "info",
          "Pencarian aktif di Object Database",
          "Pencarian berdasarkan Model ID (exact + prefix) dan nama (substring, case-insensitive) sudah berjalan. Data akan terisi setelah impor sumber objek GTA SA pada fase berikutnya.",
        ),
        notice(
          "violet",
          "Tidak ada data GTA SA yang di-hardcode",
          "Nama objek, kategori, dan definisi tidak dibundel di aplikasi. Semua isi tabel objects murni berasal dari database lokal pengguna.",
        ),
      ),
    ),
  );

  replace(body, cards, emptyState, infoPanel, policyPanel);
}
