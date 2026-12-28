// Phase 10 P10-11 — validasi Group Templates di WebView2 nyata (CDP
// 9222): simpan seleksi bergrup bersarang + material sebagai template
// bernama unik (payload clipboard P10-2 persis), nama duplikat
// ditolak, sisipkan ke scene uji lain di kamera + di tempat (relatif/
// grup/material utuh, nama unik, tidak terkunci, satu undo/redo),
// dialog daftar template, rename, hapus template, dua scene uji unik
// + template uji dibersihkan script sendiri.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai. Prompt recovery dijawab Nanti.
// Backend berubah (migrasi 0019): restart aplikasi dulu.
//
// Usage: npm run validate:templates [-- --entry bistrobar.dff]
//        [--structural-only]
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

const USAGE = `validate-templates.mjs — validasi P10-11 group templates (CDP)

Usage:
  npm run validate:templates [-- flags]

Flags:
  --entry <name>      Entry DFF yang diduplikasi (default bistrobar.dff)
  --structural-only   Cetak rencana lalu exit 0 tanpa CDP
${CDP_USAGE}

PERINGATAN: scene Studio yang terbuka dibersihkan (tidak disimpan).
Hasil: validation/templates-validation.json +
validation/templates.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-templates", {
  "folder validation": VALIDATION_DIR,
});

if (flags["structural-only"]) {
  console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
  console.log(`rencana: entry=${flags.entry}`);
  console.log(
    "cek: simpan template grup bersarang+material, payload clipboard v1, " +
      "duplikat nama ditolak, sisip kamera/tempat scene lain relatif utuh " +
      "satu undo/redo, dialog, rename, hapus, cleanup scene+template uji.",
  );
  process.exit(0);
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timeout ${ms} ms: ${label}`)), ms),
    ),
  ]);
}

function validationExpression(entry) {
  return `(async () => {
    const d = window.__objectExplorerStudio;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const checks = {};
    const notes = [];
    const stamp = Date.now();
    const templateName = "Template Validasi " + stamp;
    const renamedName = "Template Validasi Baru " + stamp;
    let templateId = null;
    let sceneAId = null;
    let sceneBId = null;
    const S = "\\u001f";
    const P = (...seg) => seg.join(S);
    const item = (id) => d.items().find((it) => it.instanceId === id);
    const near = (a, b) => Math.abs(a - b) < 1e-6;

    const modalBtn = [...document.querySelectorAll(".modal button")]
      .find((b) => b.textContent.trim() === "Nanti");
    if (modalBtn) {
      modalBtn.click();
      notes.push("prompt recovery dijawab Nanti (draft Bent tidak disentuh)");
      await sleep(200);
    }

    try {
      d.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
      d.clearScene();
      const ids = await d.addMany(${JSON.stringify(entry)}, 4, { modelId: 966, spacing: 10 });
      await d.loadTemplate(${JSON.stringify(entry)});
      const [a, b, c, e] = ids;
      notes.push("ids=" + JSON.stringify(ids) + " items=" + d.items().length);
      const before = { a: { ...item(a) }, b: { ...item(b) } };

      // --- grup bersarang + material pada seleksi
      d.select([a, b]);
      d.groupSelected();
      d.renameGroup(item(a)?.groupName ?? "", "Rumah");
      // Subgrup butuh minimal 2 anggota (groupSelected menolak 1).
      d.select([b, e]);
      d.groupSelectedInto("Rumah");
      d.renameGroup(item(b)?.groupName ?? "", "Dapur");
      checks.nestedSetup = item(a)?.groupName === "Rumah" &&
        item(b)?.groupName === P("Rumah", "Dapur");
      notes.push("grup a=" + JSON.stringify(item(a)?.groupName) +
        " b=" + JSON.stringify(item(b)?.groupName) +
        " semua=" + JSON.stringify(d.items().map((it) => it.groupName)));
      d.setMaterials(a, [{
        slot: 0, kind: "texture", modelId: 0,
        txdName: "validasi", textureName: "tpl", colorARGB: 4294967295,
      }]);

      // --- simpan template dari seleksi a+b
      d.select([a, b]);
      const saved = await d.saveTemplate(templateName);
      templateId = saved?.id ?? null;
      checks.templateSaved = Boolean(templateId) && saved.objectCount === 2;
      const info = await d.templateInfo();
      const mine = info.find((t) => t.id === templateId);
      checks.payloadIsClipboardV1 = mine?.payload?.format === "gtoe-object-clipboard" &&
        mine?.payload?.version === 1 && mine?.payload?.items?.length === 2;
      checks.payloadNestedMaterial = mine?.payload?.items?.some(
        (it) => it.group === P("Rumah", "Dapur")) &&
        mine?.payload?.items?.some((it) => it.materials?.length === 1);

      // --- nama duplikat ditolak, tidak menimpa
      const dup = await d.saveTemplate(templateName.toLowerCase());
      const afterDup = await d.templateInfo();
      checks.duplicateNameRefused = dup === null &&
        afterDup.filter((t) => t.name.toLowerCase() === templateName.toLowerCase()).length === 1;

      // --- scene uji A disimpan, lalu scene lain (kosong) untuk sisipan
      const savedA = await d.saveAs("Template Validasi A " + stamp);
      sceneAId = savedA?.id ?? null;
      checks.sceneASaved = Boolean(sceneAId);
      d.clearScene();
      checks.sceneBClean = d.items().length === 0;

      // --- sisipkan di kamera: relatif/grup/material utuh
      const inserted = await d.insertTemplate(templateId, "at-camera");
      const ins = inserted.map((id) => item(id));
      checks.insertAtCameraCount = inserted.length === 2 && d.items().length === 2;
      checks.insertRelativeIntact = ins.length === 2 &&
        near(ins[1].x - ins[0].x, before.b.x - before.a.x) &&
        near(ins[1].y - ins[0].y, before.b.y - before.a.y) &&
        near(ins[1].z - ins[0].z, before.b.z - before.a.z);
      checks.insertGroupsIntact = ins.some((it) => it.groupName === "Rumah") &&
        ins.some((it) => it.groupName === P("Rumah", "Dapur"));
      checks.insertMaterialIntact = inserted.some(
        (id) => (d.materials(id) ?? []).length === 1);
      checks.insertUnlockedSelected = ins.every((it) => !it.locked) &&
        d.transformInfo().selected.length === 2;

      // --- sisipkan lagi di tempat: nama unik, posisi tersimpan persis
      const inserted2 = await d.insertTemplate(templateId, "in-place");
      const ins2 = inserted2.map((id) => item(id));
      const names = d.items().map((it) => it.instanceName.toLowerCase());
      checks.insertInPlaceExact = ins2.length === 2 &&
        ins2.some((it) => near(it.x, before.a.x) && near(it.y, before.a.y)) &&
        ins2.some((it) => near(it.x, before.b.x) && near(it.y, before.b.y));
      checks.insertNamesUnique = new Set(names).size === names.length &&
        d.items().length === 4;

      // --- satu undo menghapus sisipan kedua saja, redo mengembalikan
      d.undo();
      checks.oneUndoInsert = d.items().length === 2;
      d.redo();
      checks.redoInsert = d.items().length === 4;

      // --- dialog daftar template menampilkan baris uji
      await d.openTemplatesDialog();
      await sleep(300);
      checks.dialogListsTemplate = Boolean(
        document.querySelector('[data-template-row="' + templateId + '"]'));
      const closeBtn = [...document.querySelectorAll(".modal button")]
        .find((btn) => btn.textContent.trim() === "Tutup");
      if (closeBtn) closeBtn.click();
      await sleep(200);

      // --- rename lalu hapus template (scene tidak disentuh)
      const renamed = await d.renameTemplate(templateId, renamedName);
      checks.templateRenamed = renamed?.name === renamedName;
      const objectsBeforeDelete = d.items().length;
      await d.deleteTemplate(templateId);
      const afterDelete = await d.templateInfo();
      checks.templateDeleted = !afterDelete.some((t) => t.id === templateId) &&
        d.items().length === objectsBeforeDelete;
      templateId = null;

      // --- simpan scene B unik, bersihkan kedua scene uji
      const savedB = await d.saveAs("Template Validasi B " + stamp);
      sceneBId = savedB?.id ?? null;
      checks.sceneBSaved = Boolean(sceneBId);
      notes.push("sceneA=" + sceneAId + " sceneB=" + sceneBId +
        " template=" + templateName);
      if (sceneAId) await d.deleteScene(sceneAId);
      if (sceneBId) await d.deleteScene(sceneBId);
      checks.testScenesDeleted = true;
      sceneAId = null;
      sceneBId = null;
      d.frame();
      await sleep(200);

      return {
        checks,
        notes,
        measurements: { objects: d.items().length },
      };
    } catch (error) {
      // Cleanup hanya data buatan script ini sendiri.
      try { if (templateId) await d.deleteTemplate(templateId); } catch { /* best effort */ }
      try { if (sceneAId) await d.deleteScene(sceneAId); } catch { /* best effort */ }
      try { if (sceneBId) await d.deleteScene(sceneBId); } catch { /* best effort */ }
      throw error;
    }
  })()`;
}

await runMain("validate-templates", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const failures = [];
  let screenshot = null;
  try {
    await gotoStudio(cdp);
    const hasHook = await cdp.eval(
      `Boolean(window.__objectExplorerStudio &&
        typeof window.__objectExplorerStudio.saveTemplate === "function" &&
        typeof window.__objectExplorerStudio.insertTemplate === "function" &&
        typeof window.__objectExplorerStudio.templateInfo === "function")`,
    );
    if (!hasHook) {
      throw new PrereqError(
        "debug hook saveTemplate/insertTemplate tidak ada — build aplikasi belum " +
          "memuat P10-11 (restart aplikasi agar migrasi 0019 jalan). " +
          "Tidak ada laporan ditulis.",
      );
    }
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    const result = await withTimeout(
      cdp.eval(validationExpression(flags.entry)),
      180000,
      "validasi templates",
    );
    for (const [name, ok] of Object.entries(result.checks ?? {})) {
      console.log(`${ok === true ? "ok  " : "FAIL"} ${name}`);
      if (ok !== true) failures.push(`checks.${name}=${ok}`);
    }
    for (const note of result.notes ?? []) console.log(`catatan: ${note}`);
    await sleep(400);
    screenshot = await cdp.screenshot(resolve(VALIDATION_DIR, "templates.png"));
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      method:
        "CDP WebView2: simpan template grup bersarang+material (payload " +
        "clipboard P10-2 v1), duplikat nama ditolak, sisip kamera/tempat " +
        "ke scene uji lain relatif utuh satu undo/redo, dialog, rename, " +
        "hapus template, dua scene uji + template uji terhapus. Scene " +
        "studio dibersihkan.",
      checks: result.checks,
      notes: result.notes,
      measurements: result.measurements,
      screenshot,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(
      resolve(VALIDATION_DIR, "templates-validation.json"),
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
      await cdp.eval(
        `window.__objectExplorerStudio.setHierarchyFilter({ query: "", visibleOnly: false, lockedOnly: false });
         window.__objectExplorerStudio.clearScene();`,
      );
    } catch {
      // best-effort cleanup
    }
    cdp.close();
  }
});
