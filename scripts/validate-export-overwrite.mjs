// Phase 8 P0-1 — export overwrite protection, automated Windows validation.
//
// Drives the REAL conflict dialog for .pwn export through CDP: a disposable
// scene with a unique name is saved, exported from the Studio export modal,
// then exported again with the same name so the Timpa / Simpan dengan nama
// baru / Batal dialog appears. Choices are clicked with real mouse events
// and every assertion reads the actual files on disk in the app's exports
// folder. Covered: first export without dialog, Batal (file untouched),
// rename (old file kept, new file written), rename onto an existing name
// (dialog again), and Timpa (file replaced).
//
// Resolver JSON is tested through the backend invoke path with a unique
// file name, labelled as such: the IDE view's button always exports the
// fixed name resolver-report.json, and this script must never overwrite or
// delete a real user export, so the fixed-name UI path is deliberately not
// driven. The invoke contract exercised is the same one the dialog uses
// (conflict result, fingerprint-checked overwrite).
//
// Side effects, stated plainly: the open Studio scene is cleared without
// saving (use a disposable scene), one uniquely named scene is created in
// the app database and deleted again, and uniquely named test files are
// written into the app exports folder and removed by this script. Existing
// user exports are never touched. GTA assets are not read or changed;
// D:\SERVER_SAMP_CEF is refused by the guard.
//
// Exit codes: 0 passed · 1 validation ran and failed (report written) ·
// 2 prerequisite missing (CDP unreachable; no report written).

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
import { assertNoForbiddenPath } from "./lib-guard.mjs";

const USAGE = `validate-export-overwrite.mjs — bukti otomatis P0-1 dialog overwrite ekspor (CDP)

Usage:
  node scripts/validate-export-overwrite.mjs [flags]

Flags:
  --structural-only  Cetak rencana pengujian lalu exit 0 tanpa CDP.
${CDP_USAGE}

Prasyarat: aplikasi berjalan dengan port debugging 9222 (lihat di atas),
scene Studio sekali pakai terbuka.

Efek samping: scene Studio yang terbuka dibersihkan script (tidak
disimpan). Satu scene bernama unik dibuat lalu dihapus, file uji bernama
unik ditulis ke folder ekspor aplikasi lalu dibersihkan script sendiri.
Ekspor pengguna yang sudah ada tidak disentuh. D:\\SERVER_SAMP_CEF ditolak.

Hasil: validation/export-overwrite-validation.json +
validation/export-overwrite-dialog.png. Exit 0 lulus, 1 gagal (laporan
ditulis), 2 prasyarat tidak terpenuhi (tanpa laporan).`;

const flags = parseFlags(process.argv.slice(2), {
  ...CDP_FLAG_SPEC,
  "structural-only": { type: "boolean", default: false },
}, USAGE);

if (flags["structural-only"]) {
  console.log([
    "structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.",
    "Rencana: dialog .pwn nyata via CDP (ekspor pertama, Batal, nama baru,",
    "nama baru bentrok, Timpa) + resolver JSON via invoke backend berlabel,",
    "asersi dari isi file nyata, file uji unik dibersihkan sendiri.",
  ].join("\n"));
  process.exit(0);
}

const token = `${Date.now().toString(36)}-${process.pid}`;
const sceneName = `p01-validate-${token}`;
const pawnName = `${sceneName}.pwn`;
const renameName = `p01-validate-${token}-baru.pwn`;
const resolverName = `p01-validate-${token}.json`;
const resolverRenameName = `p01-validate-${token}-baru.json`;
const probeName = `p01-validate-${token}-probe.pwn`;
const MARKER = `// P01 MARKER ${token}\n`;

const checks = [];
const failures = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

async function waitUntil(fn, timeoutMs, label) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await sleep(200);
  }
  throw new Error(`timeout menunggu ${label} (${timeoutMs} ms)`);
}

/** Titles of currently open modals, topmost last. */
async function modalTitles(cdp) {
  return cdp.eval(
    `Array.from(document.querySelectorAll(".modal-backdrop .modal-title")).map((n) => n.textContent)`,
  );
}

async function waitModal(cdp, title, timeoutMs = 15000) {
  return waitUntil(
    async () => (await modalTitles(cdp)).includes(title),
    timeoutMs,
    `dialog "${title}"`,
  );
}

async function waitNoModal(cdp, title, timeoutMs = 15000) {
  return waitUntil(
    async () => !(await modalTitles(cdp)).includes(title),
    timeoutMs,
    `dialog "${title}" tertutup`,
  );
}

/** Real mouse click on a button with exact text in the topmost modal. */
async function clickModalButton(cdp, text) {
  const rect = await cdp.eval(`(() => {
    const backdrops = document.querySelectorAll(".modal-backdrop");
    const top = backdrops[backdrops.length - 1];
    if (!top) return null;
    const btn = Array.from(top.querySelectorAll("button"))
      .find((b) => b.textContent.trim() === ${JSON.stringify(text)});
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!rect) throw new Error(`tombol "${text}" tidak ditemukan di dialog teratas`);
  await cdp.mouse("mouseMoved", rect.x, rect.y, { button: "none" });
  await sleep(80);
  await cdp.mouse("mousePressed", rect.x, rect.y, { button: "left", buttons: 1, clickCount: 1 });
  await sleep(60);
  await cdp.mouse("mouseReleased", rect.x, rect.y, { button: "left", buttons: 0, clickCount: 1 });
  await sleep(300);
}

async function setPromptValue(cdp, value) {
  const ok = await cdp.eval(`(() => {
    const backdrops = document.querySelectorAll(".modal-backdrop");
    const top = backdrops[backdrops.length - 1];
    const input = top && top.querySelector("input.input");
    if (!input) return false;
    input.focus();
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return input.value === ${JSON.stringify(value)};
  })()`);
  if (!ok) throw new Error("input nama baru tidak bisa diisi");
}

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);

await runMain("validate-export-overwrite", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const createdFiles = [];
  let sceneId = null;
  let exportsDir = null;
  try {
    console.log("PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak disimpan).");
    await gotoStudio(cdp);

    // Learn the exports folder from a unique probe export (backend invoke),
    // never guessing a Documents path.
    const probe = await cdp.invoke("export_pawn_file", {
      fileName: probeName, content: MARKER, overwrite: false,
      expectedSize: null, expectedModifiedMs: null,
    });
    if (probe.status !== "written") {
      throw new PrereqError(`probe ekspor tidak tertulis: ${JSON.stringify(probe)}`);
    }
    exportsDir = dirname(probe.path);
    assertNoForbiddenPath("folder ekspor aplikasi", exportsDir);
    createdFiles.push(probe.path);
    console.log(`folder ekspor: ${exportsDir}`);

    const pawnPath = join(exportsDir, pawnName);
    const renamePath = join(exportsDir, renameName);
    for (const p of [pawnPath, renamePath]) {
      if (existsSync(p)) throw new PrereqError(`file uji unik ternyata sudah ada: ${p}`);
    }
    createdFiles.push(pawnPath, renamePath);

    // Disposable scene with a unique name => unique .pwn file name.
    await cdp.eval(`window.__objectExplorerStudio.clearScene()`);
    await cdp.eval(
      `window.__objectExplorerStudio.addMany("bar_gatebar01.dff", 1, { modelId: 966 })`,
    );
    const saved = await cdp.eval(
      `window.__objectExplorerStudio.saveAs(${JSON.stringify(sceneName)})`,
    );
    if (!saved?.id) throw new Error("scene uji unik gagal disimpan");
    sceneId = saved.id;

    const clickExport = async () => {
      await cdp.eval(`window.__objectExplorerStudio.openExportDialog()`);
      await waitModal(cdp, "Export Pawn");
      await clickModalButton(cdp, "Export .pwn");
    };
    const closeExportModal = async () => {
      if ((await modalTitles(cdp)).includes("Export Pawn")) {
        await clickModalButton(cdp, "Tutup");
        await waitNoModal(cdp, "Export Pawn");
      }
    };

    // 1. First export: written directly, no conflict dialog.
    await clickExport();
    await waitUntil(() => existsSync(pawnPath), 15000, "file .pwn pertama tertulis");
    check("ekspor .pwn pertama tertulis tanpa dialog konflik",
      !(await modalTitles(cdp)).includes("File ekspor sudah ada") &&
        (read(pawnPath) ?? "").includes("966"),
      pawnPath);

    // Mark the file so later choices are provable from disk content.
    writeFileSync(pawnPath, MARKER);

    // 2. Same name again: dialog appears; Batal leaves the file untouched.
    await clickModalButton(cdp, "Export .pwn");
    await waitModal(cdp, "File ekspor sudah ada");
    const shot = await cdp.screenshot(
      resolve(VALIDATION_DIR, "export-overwrite-dialog.png"),
    );
    check("ekspor nama sama memunculkan dialog konflik", true, shot.file);
    await clickModalButton(cdp, "Batal");
    await waitNoModal(cdp, "File ekspor sudah ada");
    check("Batal tidak mengubah file lama", read(pawnPath) === MARKER);

    // 3. Rename: old file kept, new file written.
    await clickModalButton(cdp, "Export .pwn");
    await waitModal(cdp, "File ekspor sudah ada");
    await clickModalButton(cdp, "Simpan dengan nama baru");
    await waitModal(cdp, "Simpan dengan nama baru");
    await setPromptValue(cdp, renameName);
    await clickModalButton(cdp, "Simpan");
    await waitUntil(() => existsSync(renamePath), 15000, "file nama baru tertulis");
    await waitNoModal(cdp, "Simpan dengan nama baru");
    check("nama baru: file lama tetap, file baru ada",
      read(pawnPath) === MARKER && (read(renamePath) ?? "").includes("966"));
    const renameContent = read(renamePath);

    // 4. Rename onto an existing name: dialog again, then Batal.
    await clickModalButton(cdp, "Export .pwn");
    await waitModal(cdp, "File ekspor sudah ada");
    await clickModalButton(cdp, "Simpan dengan nama baru");
    await waitModal(cdp, "Simpan dengan nama baru");
    await setPromptValue(cdp, renameName);
    await clickModalButton(cdp, "Simpan");
    await waitModal(cdp, "File ekspor sudah ada");
    check("nama baru yang sudah ada memunculkan dialog lagi", true);
    await clickModalButton(cdp, "Batal");
    await waitNoModal(cdp, "File ekspor sudah ada");
    check("Batal setelah nama bentrok tidak mengubah kedua file",
      read(pawnPath) === MARKER && read(renamePath) === renameContent);

    // 5. Timpa: the marked file is replaced, the renamed file untouched.
    await clickModalButton(cdp, "Export .pwn");
    await waitModal(cdp, "File ekspor sudah ada");
    await clickModalButton(cdp, "Timpa");
    await waitNoModal(cdp, "File ekspor sudah ada");
    await waitUntil(
      () => read(pawnPath) !== MARKER && (read(pawnPath) ?? "").includes("966"),
      15000, "file tertimpa isi ekspor",
    );
    check("Timpa mengganti file lama, file nama baru tetap",
      read(renamePath) === renameContent);
    await closeExportModal();

    // Resolver JSON via backend invoke (labelled): the IDE button uses the
    // fixed name resolver-report.json, which this script must not touch.
    console.log("resolver JSON: jalur invoke backend (nama UI tetap tidak disentuh)");
    const resolverPath = join(exportsDir, resolverName);
    const resolverRenamePath = join(exportsDir, resolverRenameName);
    createdFiles.push(resolverPath, resolverRenamePath);
    const attempt = (fileName, overwrite, expectedSize, expectedModifiedMs) =>
      cdp.invoke("export_resolver_report", {
        fileName, overwrite, expectedSize, expectedModifiedMs,
      });

    const r1 = await attempt(resolverName, false, null, null);
    check("resolver ekspor pertama tertulis", r1.status === "written" &&
      existsSync(resolverPath), r1.path);
    writeFileSync(resolverPath, MARKER);
    const r2 = await attempt(resolverName, false, null, null);
    check("resolver nama sama konflik, file tidak berubah (setara Batal)",
      r2.status === "conflict" && read(resolverPath) === MARKER);
    const r3 = await attempt(resolverRenameName, false, null, null);
    check("resolver nama baru tertulis, file lama tetap",
      r3.status === "written" && existsSync(resolverRenamePath) &&
        read(resolverPath) === MARKER);
    const r4 = await attempt(resolverRenameName, false, null, null);
    check("resolver nama baru bentrok konflik lagi", r4.status === "conflict");
    const r5 = await attempt(resolverName, true, r2.existingSize, r2.existingModifiedMs);
    check("resolver Timpa dengan fingerprint mengganti file",
      r5.status === "written" && read(resolverPath) !== MARKER &&
        (read(resolverPath) ?? "").trimStart().startsWith("{"));
  } catch (error) {
    if (error instanceof PrereqError || error?.exitCode === 2) throw error;
    check("alur validasi selesai tanpa error", false, error?.message ?? String(error));
  } finally {
    // Clean up only this script's own unique files and scene.
    for (const p of createdFiles) {
      try { rmSync(p, { force: true }); } catch { /* reported below */ }
    }
    const leftovers = createdFiles.filter((p) => existsSync(p));
    if (leftovers.length) {
      check("file uji unik dibersihkan", false, leftovers.join(", "));
    } else if (createdFiles.length) {
      console.log(`ok   file uji unik dibersihkan (${createdFiles.length} file)`);
    }
    if (sceneId !== null) {
      try {
        await cdp.eval(`window.__objectExplorerStudio.deleteScene(${sceneId})`);
        await cdp.eval(`window.__objectExplorerStudio.clearScene()`);
        console.log("ok   scene uji unik dihapus, scene dibersihkan");
      } catch (error) {
        check("scene uji unik dihapus", false, error?.message ?? String(error));
      }
    }
    cdp.close();
  }

  const report = {
    mode: "cdp-dialog-pwn+backend-invoke-resolver",
    exportsDir,
    checks,
    failures: failures.length,
  };
  const json = writeJson(
    resolve(VALIDATION_DIR, "export-overwrite-validation.json"), report,
  );
  console.log(JSON.stringify({ ...report, checks: checks.length, json }, null, 2));
  console.log(failures.length ? `GAGAL (exit 1): ${failures.join("; ")}` : "LULUS (exit 0)");
  return failures.length ? 1 : 0;
});
