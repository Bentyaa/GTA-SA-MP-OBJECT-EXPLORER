// P12-6 Workflow & Accessibility — validasi Windows (CDP 9222).
// Membuktikan di WebView2 nyata: tooltip menu/tool/status, bantuan
// pintasan dari registry tunggal, indikator tool aktif, status bar,
// feedback input transform modal, menu konteks ter-clamp + navigasi
// panah + Esc (seleksi utuh), menu header panah/kanan/Esc, input
// teks/angka tidak tertangkap shortcut global, modal aria + Tab
// trap + Esc, empty state.
// PERINGATAN: scene terbuka dibersihkan (tidak disimpan); scene uji
// unik dibuat lalu dihapus; prompt recovery dijawab Nanti.
// Exit: 0 lulus · 1 gagal · 2 prasyarat (tanpa laporan).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC, CDP_USAGE, VALIDATION_DIR, PrereqError,
  connectCdp, gotoStudio, parseFlags, runMain, writeJson,
} from "./lib-cdp.mjs";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const USAGE = `validate-phase12-workflow.mjs — validasi P12-6 workflow/a11y (CDP)
Usage: npm run validate:phase12-workflow [-- flags]
Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}
PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/phase12-workflow-validation.json + .png.`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  entry: { type: "string", default: "bistrobar.dff" },
  "structural-only": { type: "boolean", default: false },
}, USAGE);

assertNoForbiddenPathsOrExit("validate-phase12-workflow", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}; tooltip, registry help, tool aktif, status, modal transform feedback, context clamp+panah+Esc, header panah, input typing guard, modal trap, empty state, screenshot, scene uji dihapus.`);
  process.exit(0);
}

await runMain("validate-phase12-workflow", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let testSceneId = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio?.shortcutsInfo && window.__objectExplorerStudio?.openContextMenuAt)`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook Studio tidak ada — build aplikasi belum memuat P12-6. Build ulang lalu ulangi. Tanpa laporan.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const modalBtn = [...document.querySelectorAll(".modal button")]
        .find((b) => b.textContent.trim() === "Nanti");
      if (modalBtn) { modalBtn.click(); await sleep(200); }
      d.setAutosave(false);
      await d.cancelPlacement();
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: 966, at: [0, 0, 0] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      const saved = await d.saveAs("Phase12 Workflow Validasi " + Date.now());
      d.select([a]);
      await sleep(400);
      return { a, sceneId: saved?.id ?? null, item: d.items().find((i) => i.instanceId === a) };
    })()`);
    testSceneId = setup.sceneId;
    checks.uniqueSceneSaved = Boolean(testSceneId);

    // Tooltip + tool aktif + status bar.
    const chrome = await cdp.eval(`(() => {
      const rail = [...document.querySelectorAll("[data-blender-tool]")];
      const menuItems = [...document.querySelectorAll(".blender-menu-item")];
      const status = document.querySelector(".studio-status");
      const center = document.querySelector(".studio-status-item--center");
      return {
        railTitles: rail.every((b) => b.title && b.getAttribute("aria-label")),
        railPressed: rail.map((b) => b.getAttribute("aria-pressed")),
        menuTitles: menuItems.length > 0 && menuItems.every((b) => b.title),
        statusLabel: status?.getAttribute("aria-label"),
        centerRole: center?.getAttribute("role"),
        centerText: center?.textContent,
        overlayLive: document.querySelector(".studio-overlay")?.getAttribute("aria-live"),
      };
    })()`);
    notes.push(`chrome=${JSON.stringify(chrome)}`);
    checks.tooltipsPresent = chrome.railTitles && chrome.menuTitles;
    checks.activeToolIndicated = chrome.railPressed.includes("true");
    checks.statusBarAccessible = chrome.statusLabel === "Status bar" &&
      chrome.centerRole === "status" && Boolean(chrome.centerText) &&
      chrome.overlayLive === "polite";

    // Bantuan pintasan = registry tunggal; modal aria + Tab trap + Esc.
    const help = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const registry = d.shortcutsInfo().shortcuts;
      d.openShortcutsDialog();
      await sleep(300);
      const dialog = document.querySelector('.modal[role="dialog"]');
      const rows = [...document.querySelectorAll("[data-shortcut-id]")];
      const rowIds = rows.map((r) => r.getAttribute("data-shortcut-id"));
      const labelledby = dialog?.getAttribute("aria-labelledby");
      const titleOk = Boolean(labelledby && document.getElementById(labelledby));
      const focusInside = Boolean(dialog && dialog.contains(document.activeElement));
      // Tab berulang tidak boleh keluar dari dialog.
      let trapOk = true;
      for (let i = 0; i < 6; i += 1) {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",
          { key: "Tab", bubbles: true, cancelable: true }));
        await sleep(60);
        if (!dialog.contains(document.activeElement)) trapOk = false;
      }
      window.dispatchEvent(new KeyboardEvent("keydown",
        { key: "Escape", bubbles: true, cancelable: true }));
      await sleep(250);
      return {
        registryCount: registry.length, rowCount: rows.length,
        idsMatch: JSON.stringify(rowIds) === JSON.stringify(registry.map((s) => s.id)),
        ariaModal: dialog?.getAttribute("aria-modal"), titleOk, focusInside, trapOk,
        closedAfterEsc: !document.querySelector('.modal[role="dialog"]'),
      };
    })()`);
    notes.push(`help=${JSON.stringify(help)}`);
    checks.shortcutHelpFromRegistry = help.idsMatch && help.rowCount === help.registryCount;
    checks.modalAccessible = help.ariaModal === "true" && help.titleOk && help.focusInside;
    checks.modalTabTrapAndEsc = help.trapOk && help.closedAfterEsc;

    // Menu header: ArrowDown fokus item, ArrowRight pindah menu,
    // Esc tutup + fokus kembali ke tombol header.
    const headerNav = await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const editBtn = document.querySelector('[data-blender-menu-btn="Edit"]');
      editBtn?.focus();
      editBtn?.dispatchEvent(new KeyboardEvent("keydown",
        { key: "ArrowDown", bubbles: true, cancelable: true }));
      await sleep(200);
      const firstFocused = document.activeElement?.classList.contains("blender-menu-item");
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",
        { key: "ArrowRight", bubbles: true, cancelable: true }));
      await sleep(200);
      const addOpen = document.querySelector('[data-blender-menu="Add"]')?.hidden === false;
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown",
        { key: "Escape", bubbles: true, cancelable: true }));
      await sleep(200);
      return {
        firstFocused, addOpen,
        closed: document.querySelector('[data-blender-menu="Add"]')?.hidden === true,
        focusBack: document.activeElement ===
          document.querySelector('[data-blender-menu-btn="Add"]'),
        selectionKept: window.__objectExplorerStudio.state().selected.length === 1,
      };
    })()`);
    notes.push(`headerNav=${JSON.stringify(headerNav)}`);
    checks.headerMenuKeyboard = headerNav.firstFocused && headerNav.addOpen &&
      headerNav.closed && headerNav.focusBack && headerNav.selectionKept;

    // Menu konteks di pojok kanan-bawah: ter-clamp, fokus item
    // pertama, ArrowDown bergerak, Esc menutup tanpa hapus seleksi.
    const ctx = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      d.openContextMenuAt(window.innerWidth - 2, window.innerHeight - 2);
      await sleep(250);
      const menu = document.querySelector(".blender-context-menu");
      const rect = menu?.getBoundingClientRect();
      const first = document.activeElement;
      first?.dispatchEvent(new KeyboardEvent("keydown",
        { key: "ArrowDown", bubbles: true, cancelable: true }));
      await sleep(120);
      const moved = document.activeElement !== first &&
        document.activeElement?.classList.contains("blender-context-item");
      window.dispatchEvent(new KeyboardEvent("keydown",
        { key: "Escape", bubbles: true, cancelable: true }));
      await sleep(200);
      return {
        clamped: Boolean(rect) && rect.left >= 0 && rect.top >= 0 &&
          rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
        ariaLabel: menu?.getAttribute("aria-label"),
        firstFocused: first?.classList.contains("blender-context-item"),
        moved,
        closed: !document.querySelector(".blender-context-menu"),
        selectionKept: d.state().selected.length === 1,
      };
    })()`);
    notes.push(`ctx=${JSON.stringify(ctx)}`);
    checks.contextMenuClamped = ctx.clamped && Boolean(ctx.ariaLabel);
    checks.contextMenuKeyboard = ctx.firstFocused && ctx.moved && ctx.closed && ctx.selectionKept;

    // Input teks/angka tidak tertangkap shortcut global (g/x/Delete).
    const typing = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const input = document.querySelector('.studio-lib-search input, input[type="search"]');
      input?.focus();
      for (const key of ["g", "x", "Delete", "Escape"]) {
        input?.dispatchEvent(new KeyboardEvent("keydown",
          { key, bubbles: true, cancelable: true }));
        await sleep(80);
      }
      const after = d.state();
      input?.blur();
      return {
        objects: after.objectCount, selected: after.selected.length,
        modal: d.modalTransformInfo()?.active ?? false,
      };
    })()`);
    notes.push(`typing=${JSON.stringify(typing)}`);
    checks.typingNotCaptured = typing.objects === 1 && typing.selected === 1 && !typing.modal;

    // Feedback transform modal: bar status tampil, input angka
    // terbaca, Esc membatalkan persis (posisi tidak berubah).
    const modalFlow = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const before = d.items()[0];
      d.startModalTransform("grab");
      await sleep(200);
      const bar = document.querySelector("[data-modal-bar]");
      const barShown = bar && !bar.hidden && bar.textContent.length > 0;
      const barRole = bar?.getAttribute("role");
      d.feedModalKey("x");
      d.feedModalKey("5");
      await sleep(200);
      const numericText = bar?.textContent ?? "";
      d.feedModalKey("Escape");
      await sleep(250);
      const after = d.items()[0];
      return {
        barShown, barRole, numericText,
        unchanged: before.x === after.x && before.y === after.y && before.z === after.z,
        barHidden: bar?.hidden === true,
      };
    })()`);
    notes.push(`modalFlow=${JSON.stringify(modalFlow)}`);
    checks.transformInputFeedback = modalFlow.barShown && modalFlow.barRole === "status" &&
      modalFlow.numericText.includes("5");
    checks.modalCancelExact = modalFlow.unchanged && modalFlow.barHidden;

    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "phase12-workflow.png"));

    // Empty state hierarchy (scene dikosongkan, scene uji tetap ada
    // di DB sampai cleanup menghapusnya).
    const empty = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      d.clearScene();
      await sleep(300);
      const node = document.querySelector(".studio-tree-empty");
      return { role: node?.getAttribute("role"), text: node?.textContent?.trim() };
    })()`);
    notes.push(`empty=${JSON.stringify(empty)}`);
    checks.emptyStateAccessible = empty.role === "status" && Boolean(empty.text);
  } finally {
    if (testSceneId !== null) {
      const deleted = await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        d.clearScene();
        return d.deleteScene(${JSON.stringify(testSceneId)});
      })()`).catch(() => false);
      checks.testSceneDeleted = typeof deleted === "number" && deleted >= 1;
      notes.push(`deleteScene hasil=${JSON.stringify(deleted)}`);
    }
  }
  const failures = Object.entries(checks).filter(([, v]) => v !== true);
  for (const [name, value] of Object.entries(checks)) {
    console.log(`${value === true ? "ok  " : "FAIL"} ${name}`);
  }
  for (const note of notes) console.log(`catatan: ${note}`);
  const report = { checks, notes, failures: failures.length, screenshot };
  const json = resolve(VALIDATION_DIR, "phase12-workflow-validation.json");
  writeJson(json, report);
  console.log(JSON.stringify({ failures: failures.length, json, screenshot }, null, 2));
  if (failures.length > 0) {
    console.log("GAGAL (exit 1)");
    process.exitCode = 1;
  } else {
    console.log("LULUS (exit 0)");
  }
});
