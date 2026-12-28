// Phase 10 P10-1 — validasi recovery saat startup (Windows, CDP 9222).
//
// Yang dibuktikan run ini di WebView2 nyata, scene uji unik dibuat
// lalu dihapus script (draft Bent dijawab Nanti, tidak disentuh):
//   - reload aplikasi ke dashboard menampilkan modal recovery di
//     dashboard (bukan hanya setelah masuk Mapping Studio);
//   - Nanti menutup modal, draft tetap ada, dan modal yang sama tidak
//     muncul lagi dalam sesi yang sama (dashboard maupun Studio);
//   - Buang draft dari modal dashboard menghapus draft dan simpan
//     manual lama terbukti utuh (objek kembali ke posisi manual);
//   - Pulihkan dari dashboard membuka Studio dengan draft termuat
//     dirty, tanpa modal kedua.
// Yang TIDAK dibuktikan: tutup paksa (End Task) nyata oleh Bent —
// reload halaman menjalankan bootstrap yang sama, tetapi crash nyata
// + Buang tetap uji manual Bent (protokol di laporan Stage 1).
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Halaman dimuat ulang script.
//
// Usage: npm run validate:recovery-startup [-- --entry bistrobar.dff]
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

const USAGE = `validate-recovery-startup.mjs — validasi P10-1 recovery startup (CDP)

Usage:
  npm run validate:recovery-startup [-- flags]

Flags:
  --entry <name>      Entry DFF objek uji (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan),
halaman dimuat ulang ke dashboard. Scene uji unik dibuat lalu dihapus
script; prompt recovery Bent dijawab Nanti.
Hasil: validation/recovery-startup-validation.json + .png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-recovery-startup", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}`);
  console.log(
    "cek: modal recovery di dashboard setelah reload, Nanti tanpa " +
      "pengulangan sesi, Buang membuktikan simpan manual utuh, " +
      "Pulihkan dari dashboard memuat draft dirty di Studio tanpa " +
      "modal kedua. Scene uji unik dihapus, draft Bent dijawab Nanti.",
  );
  process.exit(0);
}

const modalState = (cdp) =>
  cdp.eval(`(() => {
    const modal = document.querySelector(".modal");
    if (!modal) return null;
    return {
      title: modal.querySelector(".modal-title")?.textContent?.trim() ?? "",
      body: modal.querySelector(".modal-body")?.textContent?.trim() ?? "",
      buttons: [...modal.querySelectorAll("button")].map((b) => b.textContent.trim()),
      hash: window.location.hash,
    };
  })()`);

async function waitModal(cdp, timeoutMs = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const modal = await modalState(cdp).catch(() => null);
    if (modal && modal.title.includes("Pulihkan draft")) return modal;
    await sleep(250);
  }
  return null;
}

async function clickModalButton(cdp, label) {
  return cdp.eval(`(() => {
    const btn = [...document.querySelectorAll(".modal button")]
      .find((b) => b.textContent.trim() === ${JSON.stringify(label)});
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
}

await runMain("validate-recovery-startup", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const checks = {};
  const notes = [];
  let sceneId = null;
  let sceneName = null;
  let autosaveWas = null;
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.autosaveNow === "function" &&
        window.__objectExplorerRecovery &&
        typeof window.__objectExplorerRecovery.checkStartup === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "hook recovery startup tidak ada — build aplikasi belum memuat " +
          "P10-1. Build ulang aplikasi lalu ulangi. Tanpa laporan.",
      );
    }
    // Prompt milik Bent: jawab Nanti, jangan sentuh draft-nya.
    if (await clickModalButton(cdp, "Nanti")) {
      notes.push("prompt recovery yang sudah tampil dijawab Nanti");
      await sleep(300);
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");

    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const autosaveWas = d.environmentInfo().autosave.enabled;
      d.setAutosave(true);
      await d.cancelPlacement();
      d.clearScene();
      const objId = await d.addObject(${JSON.stringify(flags.entry)}, { at: [0, 0, 0] });
      const name = "P10-1 Validasi " + Date.now();
      const saved = await d.saveAs(name);
      const item = d.items()[0];
      d.transform(item.instanceId, { x: 42 });
      const draft = await d.autosaveNow(true);
      return {
        autosaveWas, sceneId: saved?.id ?? d.state().sceneId, name,
        draftKey: draft?.draftKey ?? null, objId,
      };
    })()`);
    sceneId = setup.sceneId;
    sceneName = setup.name;
    autosaveWas = setup.autosaveWas;
    checks.uniqueSceneAndDraft =
      sceneId !== null && setup.draftKey === `scene:${sceneId}`;
    notes.push(`scene uji id=${sceneId} nama=${sceneName} draft=${setup.draftKey}`);

    // --- reload ke dashboard: modal harus muncul di dashboard
    await cdp.eval(`window.location.hash = "#/dashboard"`).catch(() => {});
    await sleep(400);
    await cdp.eval(`window.location.reload()`).catch(() => {});
    let modal = await waitModal(cdp, 15000);
    checks.startupModalOnDashboard =
      modal !== null && modal.hash.includes("dashboard");
    notes.push(`modal dashboard: ${JSON.stringify(modal)}`);
    screenshot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "recovery-startup.png"),
    );
    // Modal pertama bisa milik Bent: jawab Nanti, lalu minta cek lagi
    // sampai modal scene uji yang tampil (gate per draft).
    let guard = 0;
    while (modal && !modal.body.includes(sceneName) && guard < 5) {
      guard += 1;
      notes.push("modal draft lain dijawab Nanti (tidak disentuh)");
      await clickModalButton(cdp, "Nanti");
      await sleep(400);
      await cdp.eval(`window.__objectExplorerRecovery.checkStartup()`);
      modal = await waitModal(cdp, 8000);
    }
    checks.startupModalForTestDraft =
      modal !== null && modal.body.includes(sceneName);

    // --- Nanti: draft tetap, modal sama tidak berulang sesi ini
    checks.nantiCloses = (await clickModalButton(cdp, "Nanti")) === true;
    await sleep(500);
    await cdp.eval(`window.__objectExplorerRecovery.checkStartup()`);
    await sleep(1200);
    const repeatModal = await modalState(cdp);
    // Modal draft LAIN boleh tampil (gate per draft); yang tidak
    // boleh adalah modal scene uji yang sama berulang.
    checks.nantiNoRepeatOnDashboard =
      repeatModal === null || !repeatModal.body.includes(sceneName);
    if (repeatModal) {
      notes.push(`modal setelah Nanti: ${JSON.stringify(repeatModal)}`);
      await clickModalButton(cdp, "Nanti");
      await sleep(400);
    }
    const draftsAfterNanti = await cdp.eval(
      `window.__objectExplorerRecovery.findDrafts()`,
    );
    checks.nantiKeepsDraft = draftsAfterNanti.some(
      (d) => d.draftKey === `scene:${sceneId}`,
    );
    await gotoStudio(cdp);
    await sleep(1500);
    const studioModal = await modalState(cdp);
    checks.nantiNoModalInStudio =
      studioModal === null || !studioModal.body.includes(sceneName);
    if (studioModal) await clickModalButton(cdp, "Nanti");

    // --- Buang dari dashboard membuktikan simpan manual utuh
    await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      await d.openScene(${sceneId});
      const item = d.items()[0];
      d.transform(item.instanceId, { x: 43 });
      await d.autosaveNow(true);
    })()`);
    await cdp.eval(`window.location.hash = "#/dashboard"`);
    await sleep(600);
    await cdp.eval(`window.__objectExplorerRecovery.checkStartup()`);
    modal = await waitModal(cdp, 8000);
    checks.buangModalShown =
      modal !== null && modal.body.includes(sceneName);
    checks.buangClicked = (await clickModalButton(cdp, "Buang draft")) === true;
    await sleep(800);
    const draftsAfterBuang = await cdp.eval(
      `window.__objectExplorerRecovery.findDrafts()`,
    );
    checks.buangRemovesDraft = !draftsAfterBuang.some(
      (d) => d.draftKey === `scene:${sceneId}`,
    );
    await gotoStudio(cdp);
    const manual = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      await d.openScene(${sceneId});
      await new Promise((r) => setTimeout(r, 300));
      return { count: d.items().length, x: d.items()[0]?.x, dirty: d.state().dirty };
    })()`);
    checks.buangManualSaveIntact =
      manual.count === 1 && manual.x === 0 && manual.dirty === false;
    notes.push(`manual setelah Buang: ${JSON.stringify(manual)}`);

    // --- Pulihkan dari dashboard memuat draft dirty di Studio
    await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      const item = d.items()[0];
      d.transform(item.instanceId, { x: 44 });
      await d.autosaveNow(true);
    })()`);
    await cdp.eval(`window.location.hash = "#/dashboard"`);
    await sleep(600);
    await cdp.eval(`window.__objectExplorerRecovery.checkStartup()`);
    modal = await waitModal(cdp, 8000);
    checks.pulihkanModalShown =
      modal !== null && modal.body.includes(sceneName);
    checks.pulihkanClicked =
      (await clickModalButton(cdp, "Pulihkan draft")) === true;
    await sleep(2500);
    const recovered = await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      if (!d) return null;
      return {
        hash: window.location.hash,
        count: d.items().length,
        x: d.items()[0]?.x,
        dirty: d.state().dirty,
        modal: Boolean(document.querySelector(".modal")),
      };
    })()`);
    checks.pulihkanLoadsDirtyInStudio =
      recovered !== null &&
      recovered.hash.includes("studio") &&
      recovered.count === 1 &&
      recovered.x === 44 &&
      recovered.dirty === true;
    checks.pulihkanNoSecondModal = recovered !== null && recovered.modal === false;
    notes.push(`setelah Pulihkan: ${JSON.stringify(recovered)}`);

    const failures = Object.entries(checks)
      .filter(([, ok]) => ok !== true)
      .map(([name, ok]) => `checks.${name}=${ok}`);
    for (const [name, ok] of Object.entries(checks)) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
    }
    for (const note of notes) console.log(`catatan: ${note}`);
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      method:
        "CDP WebView2: scene uji unik, reload ke dashboard membuktikan " +
        "modal startup, Nanti tanpa pengulangan sesi, Buang dari " +
        "dashboard membuktikan simpan manual utuh, Pulihkan dari " +
        "dashboard memuat draft dirty di Studio tanpa modal kedua. " +
        "Draft Bent dijawab Nanti. Tutup paksa nyata tetap uji manual.",
      checks,
      notes,
      measurements: { sceneId, sceneName },
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "recovery-startup-validation.json"),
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
      await cdp.eval(`window.location.hash = "#/studio"`).catch(() => {});
      await sleep(800);
      await cdp.eval(`(async () => {
        const d = window.__objectExplorerStudio;
        if (!d) return;
        const scenes = await d.listScenes().catch(() => []);
        for (const scene of scenes) {
          if (scene.name.startsWith("P10-1 Validasi ")) {
            await d.clearDraft("scene:" + scene.id).catch(() => 0);
            await d.deleteScene(scene.id).catch(() => 0);
          }
        }
        const was = ${JSON.stringify(autosaveWas)};
        if (typeof was === "boolean") d.setAutosave(was);
        d.clearScene();
      })()`);
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
