// Validasi ulang setelah merge Phase 9 ke main: menjalankan delapan
// script validasi Phase 9 berurutan dalam satu perintah (Windows, via
// CDP port 9222, pola Phase 5-9).
//
// Urutan: hierarchy-safety (P9-1), advanced-transform (P9-2),
// arrangement (P9-3), advanced-groups (P9-4), placement (P9-5),
// environment (P9-6), pawn-import (P9-8), scene-check (P9-9).
// P9-7 dilewati keputusan Bent, tidak ada script-nya.
//
// Keamanan berurutan (diperiksa dari kode tiap script):
//   - tiap script membersihkan scene Studio di awal dan di finally,
//     menulis laporan JSON/PNG dengan nama berbeda, memulihkan
//     preferensi yang diubahnya (snap, uniform-scale, grid), dan
//     scene uji simpan/muat (P9-1, P9-6) dibuat bernama unik lalu
//     dihapus script itu sendiri;
//   - runner menolak jalan bila scene terbuka berstatus dirty
//     (perubahan Bent belum tersimpan tidak boleh dibersihkan);
//   - prompt recovery yang sudah tampil dijawab "Nanti" saja, draft
//     Bent tidak dibuang dan tidak diterapkan;
//   - autosave dimatikan selama rangkaian agar edit scene uji tidak
//     menulis draft atas scene Bent; validate-environment menyalakan
//     autosave sendiri untuk ceknya lalu memulihkannya ke mati, dan
//     runner memulihkan preferensi autosave Bent di akhir setelah
//     scene awal dibuka ulang (atau scene sementara simpan-hapus
//     bila awalnya tidak ada scene tersimpan terbuka), supaya
//     pemulihan autosave tidak menjadwalkan draft scene uji;
//   - branch git bukan "main" ditolak (exit 2) kecuali
//     --allow-non-main, agar yang divalidasi benar kode hasil merge.
//
// Perilaku kegagalan: exit 1 dari satu script tidak menghentikan
// rangkaian (semua hasil diringkas di akhir); exit 2 (prasyarat,
// mis. CDP mati) menghentikan rangkaian karena script berikutnya
// akan gagal prasyarat yang sama. --fail-fast berhenti pada exit 1
// pertama. Ringkasan ditulis ke validation/post-merge-validation.json
// hanya bila rangkaian benar-benar berjalan.
//
// PERINGATAN: scene Studio yang terbuka dibersihkan script (tidak
// disimpan). Pakai scene sekali pakai / scene tersimpan yang bersih.
//
// Usage: npm run validate:post-merge [-- --entry bistrobar.dff]
//        [--only hierarchy-safety,placement] [--fail-fast]
//        [--allow-non-main] [--structural-only]
// Exit: 0 semua lulus · 1 ada script gagal · 2 prasyarat tidak ada
// (tidak ada rangkaian yang berjalan, tanpa laporan ringkasan).

import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  REPO_ROOT,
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

const SUITE = [
  { key: "hierarchy-safety", script: "validate-hierarchy-safety.mjs", report: "hierarchy-safety-validation.json" },
  { key: "advanced-transform", script: "validate-advanced-transform.mjs", report: "advanced-transform-validation.json" },
  { key: "arrangement", script: "validate-arrangement.mjs", report: "arrangement-validation.json" },
  { key: "advanced-groups", script: "validate-advanced-groups.mjs", report: "advanced-groups-validation.json" },
  { key: "placement", script: "validate-placement.mjs", report: "placement-validation.json" },
  { key: "environment", script: "validate-environment.mjs", report: "environment-validation.json" },
  { key: "pawn-import", script: "validate-pawn-import.mjs", report: "pawn-import-validation.json" },
  { key: "scene-check", script: "validate-scene-check.mjs", report: "scene-check-validation.json" },
];

const CHILD_TIMEOUT_MS = 600000;

const USAGE = `validate-post-merge.mjs — validasi ulang Phase 9 setelah merge ke main (CDP)

Usage:
  npm run validate:post-merge [-- flags]

Flags:
  --entry <name>      Entry DFF untuk semua script (default bistrobar.dff)
  --only <a,b>        Hanya script dengan key ini, urutan suite dipertahankan
                      (${SUITE.map((s) => s.key).join(", ")})
  --fail-fast         Berhenti pada script gagal (exit 1) pertama
  --allow-non-main    Izinkan branch git selain main
  --structural-only   Jalankan --structural-only tiap script, tanpa CDP,
                      tanpa file ditulis
${CDP_USAGE}

Exit: 0 semua lulus · 1 ada yang gagal · 2 prasyarat tidak ada.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "bistrobar.dff" },
    only: { type: "string", default: "" },
    "fail-fast": { type: "boolean", default: false },
    "allow-non-main": { type: "boolean", default: false },
    "structural-only": { type: "boolean", default: false },
  },
  USAGE,
);

assertNoForbiddenPathsOrExit("validate-post-merge", {
  "folder validation": VALIDATION_DIR,
});

const onlyKeys = flags.only
  ? flags.only.split(",").map((k) => k.trim()).filter(Boolean)
  : null;
if (onlyKeys) {
  const unknown = onlyKeys.filter((k) => !SUITE.some((s) => s.key === k));
  if (unknown.length > 0) {
    console.error(
      `--only tidak dikenal: ${unknown.join(", ")}. Key valid: ${SUITE.map((s) => s.key).join(", ")}`,
    );
    process.exit(2);
  }
}
const suite = onlyKeys ? SUITE.filter((s) => onlyKeys.includes(s.key)) : SUITE;

function gitInfo() {
  const run = (args) => {
    try {
      const r = spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", timeout: 15000 });
      return r.status === 0 ? r.stdout.trim() : null;
    } catch {
      return null;
    }
  };
  return {
    branch: run(["rev-parse", "--abbrev-ref", "HEAD"]),
    head: run(["rev-parse", "--short", "HEAD"]),
  };
}

function runChild(item, extraArgs) {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const child = spawn(
      process.execPath,
      [resolve(REPO_ROOT, "scripts", item.script), ...extraArgs],
      { cwd: REPO_ROOT, stdio: "inherit" },
    );
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, CHILD_TIMEOUT_MS);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolvePromise({
        exitCode: 1,
        durationMs: Date.now() - started,
        error: String(error?.message ?? error),
      });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({
        exitCode: timedOut ? 1 : (code ?? 1),
        durationMs: Date.now() - started,
        error: timedOut ? `timeout ${CHILD_TIMEOUT_MS} ms, proses dihentikan` : null,
      });
    });
  });
}

function statusOf(exitCode) {
  if (exitCode === 0) return "lulus";
  if (exitCode === 2) return "prasyarat";
  return "gagal";
}

/** Klik "Nanti" pada prompt recovery bila tampil; jangan pernah Buang/Pulihkan. */
async function answerRecoveryPromptLater(cdp) {
  for (let i = 0; i < 20; i += 1) {
    const clicked = await cdp.eval(
      `(() => {
        const btn = [...document.querySelectorAll(".modal button")]
          .find((b) => b.textContent.trim() === "Nanti");
        if (!btn) return false;
        btn.click();
        return true;
      })()`,
    );
    if (clicked) {
      await sleep(200);
      return true;
    }
    await sleep(100);
  }
  return false;
}

async function preflight(cdp) {
  await gotoStudio(cdp);
  const recoveryAnswered = await answerRecoveryPromptLater(cdp);
  const info = await cdp.eval(
    `(() => {
      const d = window.__objectExplorerStudio;
      if (!d || typeof d.state !== "function" ||
          typeof d.environmentInfo !== "function" ||
          typeof d.setAutosave !== "function") return null;
      const s = d.state();
      return {
        sceneId: s.sceneId ?? null,
        sceneName: s.sceneName ?? null,
        dirty: s.dirty === true,
        objectCount: s.objectCount ?? null,
        autosaveEnabled: d.environmentInfo().autosave.enabled === true,
      };
    })()`,
  );
  if (!info) {
    throw new PrereqError(
      "debug hook state/environmentInfo/setAutosave tidak ada — build aplikasi " +
        "belum memuat Phase 9. Build ulang aplikasi dari main lalu ulangi. " +
        "Tidak ada validasi yang dijalankan dan tidak ada laporan yang ditulis.",
    );
  }
  if (info.dirty) {
    throw new PrereqError(
      `scene terbuka "${info.sceneName ?? "(tanpa nama)"}" berstatus dirty ` +
        "(ada perubahan belum tersimpan). Rangkaian ini membersihkan scene " +
        "Studio, jadi simpan atau buang perubahan itu dulu, buka scene " +
        "sekali pakai yang bersih, lalu ulangi. Tidak ada yang dijalankan.",
    );
  }
  // Autosave mati selama rangkaian: edit scene uji tidak boleh menulis
  // draft atas scene Bent. validate-environment menyalakannya sendiri.
  await cdp.eval(`window.__objectExplorerStudio.setAutosave(false)`);
  return { ...info, recoveryPromptAnsweredLater: recoveryAnswered };
}

async function restore(cdp, pre) {
  const notes = [];
  await gotoStudio(cdp);
  if (await answerRecoveryPromptLater(cdp)) {
    notes.push("prompt recovery yang tampil dijawab Nanti (draft Bent tidak disentuh)");
  }
  const result = await cdp.eval(
    `(async () => {
      const d = window.__objectExplorerStudio;
      const out = { reopenedOriginal: false, tempSceneUsed: false, autosaveEnabled: null, dirty: null, error: null };
      try {
        await d.cancelPlacement();
        d.clearScene();
        const originalId = ${JSON.stringify(pre.sceneId)};
        if (originalId !== null) {
          const scenes = await d.listScenes().catch(() => []);
          if (scenes.some((s) => s.id === originalId)) {
            out.reopenedOriginal = (await d.openScene(originalId)) === true;
          }
        }
        if (!out.reopenedOriginal && d.state().dirty === true) {
          // Tidak ada scene awal untuk dibuka ulang: simpan scene kosong
          // sementara lalu hapus, agar status dirty bersih dan pemulihan
          // autosave tidak menjadwalkan draft scene uji.
          const saved = await d.saveAs("P9 Post-merge Validasi " + Date.now());
          if (saved && typeof saved.id === "number") {
            out.tempSceneUsed = true;
            await d.deleteScene(saved.id).catch(() => 0);
          }
        }
        d.setAutosave(${JSON.stringify(pre.autosaveEnabled)});
        out.autosaveEnabled = d.environmentInfo().autosave.enabled === true;
        out.dirty = d.state().dirty === true;
      } catch (error) {
        out.error = String(error?.message ?? error);
      }
      return out;
    })()`,
  );
  return { ...result, notes };
}

await runMain("validate-post-merge", async () => {
  const git = gitInfo();
  const structural = flags["structural-only"];

  if (git.branch && git.branch !== "main" && !flags["allow-non-main"] && !structural) {
    throw new PrereqError(
      `branch git saat ini "${git.branch}", bukan "main". Validasi ulang ` +
        "setelah merge harus menguji kode main: git checkout main lalu " +
        "git pull, atau beri --allow-non-main bila memang disengaja. " +
        "Tidak ada yang dijalankan.",
    );
  }
  if (git.branch && git.branch !== "main") {
    console.log(
      `PERINGATAN: branch git "${git.branch}" (HEAD ${git.head ?? "?"}), bukan main.`,
    );
  } else if (!git.branch) {
    console.log("PERINGATAN: branch git tidak terbaca; lanjut tanpa verifikasi branch.");
  } else {
    console.log(`branch main @ ${git.head ?? "?"}`);
  }

  const childArgs = structural
    ? ["--structural-only", "--entry", flags.entry]
    : [
        "--entry", flags.entry,
        "--cdp-host", flags["cdp-host"],
        "--cdp-port", String(flags["cdp-port"]),
      ];

  if (structural) {
    console.log("structural-only: tidak ada CDP yang dihubungi, tidak ada file ditulis.");
    console.log(`rencana: ${suite.map((s) => s.key).join(" -> ")} entry=${flags.entry}`);
    const results = [];
    let stopped = false;
    for (const item of suite) {
      if (stopped) {
        results.push({ key: item.key, status: "dilewati", exitCode: null });
        continue;
      }
      console.log(`\n=== ${item.key} (${item.script} --structural-only) ===`);
      const r = await runChild(item, childArgs);
      results.push({ key: item.key, status: statusOf(r.exitCode), exitCode: r.exitCode });
      if (r.exitCode === 2 || (flags["fail-fast"] && r.exitCode !== 0)) stopped = true;
    }
    console.log("\n--- ringkasan structural ---");
    for (const r of results) console.log(`${r.status.padEnd(10)} ${r.key} exit=${r.exitCode ?? "-"}`);
    if (results.some((r) => r.exitCode === 2)) return 2;
    return results.some((r) => r.exitCode !== 0 && r.exitCode !== null) ? 1 : 0;
  }

  console.log(
    "PERINGATAN: scene Studio yang terbuka dibersihkan rangkaian ini " +
      "(tidak disimpan). Pakai scene sekali pakai yang bersih.",
  );

  let pre = null;
  {
    const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
    try {
      pre = await preflight(cdp);
    } finally {
      cdp.close();
    }
  }
  console.log(
    `preflight: scene awal id=${pre.sceneId ?? "-"} nama=${JSON.stringify(pre.sceneName)} ` +
      `dirty=false autosaveWas=${pre.autosaveEnabled} (dimatikan selama rangkaian)` +
      (pre.recoveryPromptAnsweredLater
        ? "; prompt recovery dijawab Nanti, draft Bent tidak disentuh"
        : ""),
  );

  const results = [];
  let stoppedReason = null;
  let restoreInfo = null;
  try {
    for (const item of suite) {
      if (stoppedReason) {
        results.push({
          key: item.key, script: item.script, status: "dilewati",
          exitCode: null, durationMs: null, report: null, error: stoppedReason,
        });
        continue;
      }
      console.log(`\n=== ${item.key} (${item.script}) ===`);
      const r = await runChild(item, childArgs);
      const status = r.error && r.exitCode === 1 ? "gagal" : statusOf(r.exitCode);
      results.push({
        key: item.key,
        script: item.script,
        status,
        exitCode: r.exitCode,
        durationMs: r.durationMs,
        report: r.exitCode === 2 ? null : resolve(VALIDATION_DIR, item.report),
        error: r.error,
      });
      console.log(`--- ${item.key}: ${status} (exit ${r.exitCode}, ${Math.round(r.durationMs / 1000)} dtk) ---`);
      if (r.exitCode === 2) {
        stoppedReason = `berhenti: ${item.key} exit 2 (prasyarat), script berikutnya dilewati`;
      } else if (flags["fail-fast"] && r.exitCode !== 0) {
        stoppedReason = `berhenti: --fail-fast pada ${item.key} exit ${r.exitCode}`;
      }
    }
  } finally {
    // Pulihkan autosave Bent apa pun hasil rangkaian (best-effort bila
    // CDP sudah mati; kegagalan pemulihan dicatat, tidak disembunyikan).
    let restoreResult = null;
    try {
      const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
      try {
        restoreResult = await restore(cdp, pre);
      } finally {
        cdp.close();
      }
    } catch (error) {
      restoreResult = { error: `CDP tidak terjangkau saat pemulihan: ${error?.message ?? error}` };
    }
    restoreInfo = restoreResult;
  }

  const failures = results.filter((r) => r.status === "gagal");
  const prereq = results.filter((r) => r.status === "prasyarat");
  const exitCode = prereq.length > 0 ? 2 : failures.length > 0 ? 1 : 0;

  console.log("\n--- ringkasan validasi ulang post-merge ---");
  for (const r of results) {
    console.log(
      `${r.status.padEnd(10)} ${r.key} exit=${r.exitCode ?? "-"} ` +
        `${r.durationMs === null ? "" : `${Math.round(r.durationMs / 1000)} dtk`}` +
        `${r.error ? ` (${r.error})` : ""}`,
    );
  }
  console.log(
    `pemulihan: scene awal dibuka ulang=${restoreInfo?.reopenedOriginal === true} ` +
      `scene sementara=${restoreInfo?.tempSceneUsed === true} ` +
      `autosave=${restoreInfo?.autosaveEnabled ?? "?"} (awal ${pre.autosaveEnabled}) ` +
      `dirty=${restoreInfo?.dirty ?? "?"}` +
      (restoreInfo?.error ? ` error=${restoreInfo.error}` : ""),
  );
  for (const note of restoreInfo?.notes ?? []) console.log(`catatan: ${note}`);
  if (restoreInfo?.autosaveEnabled !== pre.autosaveEnabled) {
    console.log(
      "PERINGATAN: preferensi autosave belum kembali seperti awal; " +
        "periksa toggle autosave di Studio sebelum lanjut editing.",
    );
  }

  const summaryPath = writeJson(resolve(VALIDATION_DIR, "post-merge-validation.json"), {
    generatedAt: new Date().toISOString(),
    git,
    entry: flags.entry,
    cdp: { host: flags["cdp-host"], port: flags["cdp-port"] },
    preflight: pre,
    results,
    restore: restoreInfo,
    failureCount: failures.length,
    prereqCount: prereq.length,
    exitCode,
  });
  console.log(JSON.stringify({ failures: failures.length, prereq: prereq.length, json: summaryPath }, null, 2));
  console.log(
    exitCode === 0
      ? "LULUS (exit 0): semua script Phase 9 lulus di main."
      : exitCode === 2
        ? "PRASYARAT (exit 2): rangkaian berhenti, lihat script prasyarat di atas."
        : "GAGAL (exit 1): ada script gagal, lihat ringkasan dan laporan per script.",
  );
  return exitCode;
});
