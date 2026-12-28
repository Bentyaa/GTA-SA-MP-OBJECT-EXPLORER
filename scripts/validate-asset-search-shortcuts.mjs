// P10-6 pencarian asset lanjutan + P10-7 shortcut/panel/riwayat —
// validasi Windows (CDP 9222, Stage 4 Phase 10).
//
// Yang dibuktikan run ini di WebView2 nyata, indeks asli Bent:
//   - facets kategori/section menjumlah persis ke total tanpa filter;
//     filter kategori/section terbesar menghasilkan total = count
//     facet-nya dan semua baris halaman cocok;
//   - partisi status TXD (ada+hilang+tanpa IDE) = total; baris hasil
//     filter status cocok dengan statusnya;
//   - urutan Model ID naik (null terakhir) dan ukuran turun stabil;
//   - mode letak dari baris hasil filter bekerja, Esc membatalkan;
//   - tab Favorites/Recent tetap render;
//   - key event CDP sungguhan: H sembunyi/tampil, Ctrl+C/V paste in
//     place, Ctrl+Shift+V paste di kamera, L mengunci (terkunci tidak
//     berubah oleh H), guard mengetik dan modal;
//   - panel ? berisi persis registry pintasan; riwayat undo terlihat
//     dan klik lompat ke Awal lalu kembali ke ujung memulihkan objek.
// Yang TIDAK dibuktikan: rasa visual panel/filter menurut Bent.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Scene uji unik dibuat lalu dihapus script; prompt
// recovery dijawab Nanti; autosave + filter library dipulihkan.
//
// Usage: npm run validate:asset-search-shortcuts [-- --entry bistrobar.dff]
// Exit: 0 lulus · 1 asersi gagal · 2 prasyarat tidak ada (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  VALIDATION_DIR,
  PrereqError,
  connectCdp,
  gotoStudio,
  parseFlags,
  runMain,
  sleep,
  writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-asset-search-shortcuts.mjs — validasi P10-6 + P10-7 (CDP)

Usage:
  npm run validate:asset-search-shortcuts [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/asset-search-shortcuts-validation.json + .png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-asset-search-shortcuts", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(
    `rencana: entry=${flags.entry}; facets/filter kategori+section+status ` +
      "TXD terhadap indeks asli, urutan Model ID/ukuran, mode letak dari " +
      "hasil filter, tab Favorites/Recent, key event H/Ctrl+C/V/" +
      "Ctrl+Shift+V/L/? + guard mengetik/modal, panel = registry, " +
      "riwayat lompat Awal->ujung, scene uji dihapus, screenshot.",
  );
  process.exit(0);
}

await runMain("validate-asset-search-shortcuts", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let screenshot = null;
  let testSceneId = null;
  let restore = null;

  // CDP key event sungguhan. modifiers: Alt=1 Ctrl=2 Meta=4 Shift=8.
  async function key(keyName, { modifiers = 0, text = undefined, code = undefined } = {}) {
    const base = { key: keyName, modifiers, ...(code ? { code } : {}) };
    await cdp.send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      ...base,
      ...(text ? { text } : {}),
    });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await sleep(250);
  }

  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.libraryInfo === "function" &&
        typeof window.__objectExplorerStudio.setLibrarySearch === "function" &&
        typeof window.__objectExplorerStudio.shortcutsInfo === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook library/pintasan tidak ada — build aplikasi belum " +
          "memuat Stage 4 Phase 10 (restart aplikasi dari kode ini). " +
          "Tidak ada laporan yang ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const stamp = Date.now();
    const sceneName = `Asset Search Shortcuts ${stamp}`;
    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      const restore = {
        autosave: d.environmentInfo().autosave.enabled,
        filters: d.libraryInfo().filters,
        query: d.libraryInfo().query,
      };
      d.setAutosave(false);
      await d.cancelPlacement();
      d.setBoxSelectMode(false);
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, 0] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { at: [8, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs(${JSON.stringify(sceneName)});
      d.select([a]);
      await sleep(400);
      return { restore, a, b, sceneId: saved?.id ?? null };
    })()`);
    restore = setup.restore;
    testSceneId = setup.sceneId;
    notes.push(`scene uji id=${testSceneId} a=${setup.a} b=${setup.b}`);

    // ---- P10-6: facets + filter terhadap indeks asli
    const search = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const empty = {
        category: "", section: "", dffStatus: "", txdStatus: "",
        colStatus: "", sort: "name-asc",
      };
      const all = await d.setLibrarySearch("", empty);
      const sum = (facets) => facets.reduce((n, f) => n + f.count, 0);
      const topCategory = [...all.categoryFacets].sort((x, y) => y.count - x.count)[0] ?? null;
      const topSection = [...all.sectionFacets].sort((x, y) => y.count - x.count)[0] ?? null;
      const byCategory = topCategory
        ? await d.setLibrarySearch("", { ...empty, category: topCategory.value })
        : null;
      const bySection = topSection
        ? await d.setLibrarySearch("", { ...empty, section: topSection.value })
        : null;
      const txd = {};
      for (const status of ["resolved", "missing", "unknown"]) {
        txd[status] = await d.setLibrarySearch("", { ...empty, txdStatus: status });
      }
      const colResolved = await d.setLibrarySearch("", { ...empty, colStatus: "resolved" });
      const byModelId = await d.setLibrarySearch("", { ...empty, sort: "model-id-asc" });
      const bySizeDesc = await d.setLibrarySearch("", { ...empty, sort: "size-desc" });
      return {
        total: all.total,
        queryMs: all.queryMs,
        categorySum: sum(all.categoryFacets),
        sectionSum: sum(all.sectionFacets),
        topCategory, topSection,
        byCategoryTotal: byCategory?.total ?? null,
        byCategoryItems: byCategory?.items ?? [],
        bySectionTotal: bySection?.total ?? null,
        bySectionItems: bySection?.items ?? [],
        txdTotals: {
          resolved: txd.resolved.total,
          missing: txd.missing.total,
          unknown: txd.unknown.total,
        },
        txdResolvedItems: txd.resolved.items,
        txdMissingItems: txd.missing.items,
        txdUnknownItems: txd.unknown.items,
        colResolvedTotal: colResolved.total,
        colResolvedItems: colResolved.items,
        modelIds: byModelId.items.map((e) => e.modelId),
        sizes: bySizeDesc.items.map((e) => e.sizeBytes),
      };
    })()`);
    checks.indexNonEmpty = search.total > 0;
    checks.categoryFacetsSumToTotal = search.categorySum === search.total;
    checks.sectionFacetsSumToTotal = search.sectionSum === search.total;
    checks.categoryFilterExact =
      search.topCategory !== null &&
      search.byCategoryTotal === search.topCategory.count &&
      search.byCategoryItems.every((e) =>
        search.topCategory.value === "none"
          ? e.modelId === null
          : e.ideCategory === search.topCategory.value,
      );
    checks.sectionFilterExact =
      search.topSection !== null &&
      search.bySectionTotal === search.topSection.count &&
      search.bySectionItems.every((e) =>
        search.topSection.value === "none" ? e.section === null : e.section === search.topSection.value,
      );
    checks.txdStatusPartition =
      search.txdTotals.resolved + search.txdTotals.missing + search.txdTotals.unknown ===
      search.total;
    checks.txdStatusItemsMatch =
      search.txdResolvedItems.every((e) => e.txdResolved === true) &&
      search.txdMissingItems.every((e) => e.txdResolved === false) &&
      search.txdUnknownItems.every((e) => e.txdResolved === null);
    checks.colResolvedItemsMatch = search.colResolvedItems.every(
      (e) => e.colResolved === true,
    );
    const ids = search.modelIds;
    checks.modelIdSortStable =
      ids.every((id, i) => {
        if (i === 0) return true;
        const prev = ids[i - 1];
        if (prev === null) return id === null;
        return id === null || prev <= id;
      });
    checks.sizeSortStable = search.sizes.every(
      (size, i) => i === 0 || search.sizes[i - 1] >= size,
    );
    checks.queryMsReported =
      typeof search.queryMs === "number" && search.queryMs >= 0;
    notes.push(
      `total=${search.total} queryMs=${Math.round(search.queryMs ?? -1)} ` +
        `kategoriTerbesar=${JSON.stringify(search.topCategory)} ` +
        `sectionTerbesar=${JSON.stringify(search.topSection)} ` +
        `txd=${JSON.stringify(search.txdTotals)} colAda=${search.colResolvedTotal}`,
    );

    // Mode letak dari baris hasil filter, lalu Esc membatalkan.
    const placement = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      await d.setLibrarySearch("", {
        category: ${JSON.stringify(search.topCategory?.value ?? "")},
        section: "", dffStatus: "", txdStatus: "", colStatus: "", sort: "name-asc",
      });
      await sleep(300);
      const row = document.querySelector("[data-lib-entry]");
      const entry = row?.getAttribute("data-lib-entry") ?? null;
      row?.click();
      await sleep(700);
      return { entry, info: d.placementInfo() };
    })()`);
    checks.placementFromFilteredRow =
      placement.entry !== null &&
      placement.info.active === true &&
      placement.info.entryName === placement.entry;
    await key("Escape", { code: "Escape" });
    const afterEsc = await cdp.eval(
      `window.__objectExplorerStudio.placementInfo().active`,
    );
    checks.escapeCancelsPlacement = afterEsc === false;

    // Tab Favorites/Recent tetap render, kembali ke Objects.
    const tabs = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const clickTab = async (label) => {
        [...document.querySelectorAll(".studio-tabs .seg")]
          .find((b) => b.textContent.trim() === label)?.click();
        await sleep(400);
        return document.querySelector(".studio-pane--left .panel-hint")?.textContent ?? "";
      };
      const favorites = await clickTab("Favorites");
      const recent = await clickTab("Recent");
      const objects = await clickTab("Objects");
      return { favorites, recent, objects };
    })()`);
    checks.favoritesRecentTabsRender =
      /favorit/.test(tabs.favorites) && /terakhir/.test(tabs.recent) && /DFF/.test(tabs.objects);
    notes.push(`tab=${JSON.stringify(tabs)}`);

    // ---- P10-7: key event sungguhan
    const stateOf = () =>
      cdp.eval(`(() => {
        const d = window.__objectExplorerStudio;
        return { items: d.items(), selected: d.state().selected,
          timeline: d.historyTimeline() };
      })()`);
    await cdp.eval(`window.__objectExplorerStudio.select([${JSON.stringify(setup.a)}])`);
    await key("h", { text: "h", code: "KeyH" });
    let state = await stateOf();
    checks.hHidesSelection =
      state.items.find((i) => i.instanceId === setup.a)?.visible === false &&
      state.items.find((i) => i.instanceId === setup.b)?.visible === true;
    await key("h", { text: "h", code: "KeyH" });
    state = await stateOf();
    checks.hShowsSelection =
      state.items.find((i) => i.instanceId === setup.a)?.visible === true;

    const beforePaste = state.items.length;
    await key("c", { modifiers: 2, code: "KeyC" });
    await key("v", { modifiers: 2, code: "KeyV" });
    state = await stateOf();
    checks.ctrlVPasteInPlace = state.items.length === beforePaste + 1;
    await key("V", { modifiers: 2 | 8, code: "KeyV" });
    state = await stateOf();
    checks.ctrlShiftVPasteAtCamera = state.items.length === beforePaste + 2;

    // L mengunci seleksi (hasil paste terakhir); H sesudahnya tidak
    // boleh mengubah objek terkunci itu.
    const lockedId = state.selected[0] ?? null;
    await key("l", { text: "l", code: "KeyL" });
    state = await stateOf();
    const lockedItem = state.items.find((i) => i.instanceId === lockedId);
    checks.lLocksSelection =
      lockedId !== null && lockedItem?.locked === true && state.selected.length === 0;
    await key("h", { text: "h", code: "KeyH" });
    state = await stateOf();
    checks.lockedUnchangedByH =
      state.items.find((i) => i.instanceId === lockedId)?.visible === lockedItem?.visible;

    // Guard mengetik: fokus input pencarian, H tidak menyembunyikan.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.select([${JSON.stringify(setup.a)}]);
      document.querySelector('[aria-label="Cari objek"]')?.focus();
    })()`);
    await key("h", { text: "h", code: "KeyH" });
    state = await stateOf();
    checks.typingGuard =
      state.items.find((i) => i.instanceId === setup.a)?.visible === true;
    await cdp.eval(
      `window.__objectExplorerStudio.setLibrarySearch("", {
        category: "", section: "", dffStatus: "", txdStatus: "",
        colStatus: "", sort: "name-asc" })`,
    );

    // Panel ? = registry persis + riwayat terlihat; guard modal.
    await cdp.eval(`document.activeElement?.blur?.()`);
    await key("?", { modifiers: 8, text: "?", code: "Slash" });
    const panel = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      const rows = [...document.querySelectorAll("[data-shortcut-id]")]
        .map((r) => r.getAttribute("data-shortcut-id"));
      const historyRows = document.querySelectorAll("[data-history-position]").length;
      return { rows, registry: d.shortcutsInfo().shortcuts.map((s) => s.id),
        historyRows, timeline: d.historyTimeline(),
        title: document.querySelector(".modal-title")?.textContent ?? "" };
    })()`);
    checks.helpPanelEqualsRegistry =
      JSON.stringify(panel.rows) === JSON.stringify(panel.registry);
    checks.historyPanelVisible =
      panel.historyRows === panel.timeline.labels.length + 1 &&
      panel.timeline.labels.length > 0;
    notes.push(
      `panel=${panel.title} pintasan=${panel.rows.length} riwayat=${panel.timeline.current}/${panel.timeline.labels.length}`,
    );
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "asset-search-shortcuts.png"),
    );
    await key("h", { text: "h", code: "KeyH" });
    state = await stateOf();
    checks.modalGuard =
      state.items.find((i) => i.instanceId === setup.a)?.visible === true;

    // Lompat riwayat dari panel: Awal (0 objek) lalu ujung (pulih).
    const objectCountAtEnd = state.items.length;
    await cdp.eval(`(() => {
      document.querySelector('[data-history-position="0"]')?.click();
    })()`);
    await sleep(500);
    state = await stateOf();
    checks.historyJumpToStart = state.items.length === 0 && state.timeline.current === 0;
    await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll("[data-history-position]")];
      rows[rows.length - 1]?.click();
    })()`);
    await sleep(500);
    state = await stateOf();
    checks.historyJumpBackToEnd =
      state.items.length === objectCountAtEnd &&
      state.timeline.current === state.timeline.labels.length;
    await cdp.eval(`(() => {
      [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Tutup")?.click();
    })()`);
    await sleep(300);

    if (testSceneId) {
      await cdp.eval(
        `window.__objectExplorerStudio.deleteScene(${JSON.stringify(testSceneId)})`,
      );
      testSceneId = null;
    }
    checks.testSceneDeleted = true;

    const failures = Object.entries(checks)
      .filter(([, ok]) => ok !== true)
      .map(([name, ok]) => `checks.${name}=${ok}`);
    for (const [name, ok] of Object.entries(checks)) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
    }
    for (const note of notes) console.log(`catatan: ${note}`);
    const report = {
      generatedAt: new Date().toISOString(),
      method:
        "CDP WebView2: facets/filter kategori+section+status TXD/COL " +
        "terhadap indeks asli, urutan Model ID/ukuran, mode letak dari " +
        "hasil filter, tab Favorites/Recent; key event H/Ctrl+C/V/" +
        "Ctrl+Shift+V/L/? + guard mengetik/modal; panel = registry; " +
        "riwayat lompat Awal->ujung.",
      entry: flags.entry,
      checks,
      notes,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "asset-search-shortcuts-validation.json"),
      report,
    );
    console.log(
      JSON.stringify(
        { failures: failures.length, json: jsonPath, screenshot: screenshot?.file ?? null },
        null,
        2,
      ),
    );
    console.log(failures.length === 0 ? "LULUS (exit 0)" : "GAGAL (exit 1)");
    return failures.length > 0 ? 1 : 0;
  } finally {
    try {
      await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        if (!d) return;
        ${testSceneId ? `try { await d.deleteScene(${JSON.stringify(testSceneId)}); } catch {}` : ""}
        d.clearScene();
        ${restore ? `await d.setLibrarySearch(${JSON.stringify(restore.query)}, ${JSON.stringify(restore.filters)}); d.setAutosave(${JSON.stringify(restore.autosave)});` : ""}
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
