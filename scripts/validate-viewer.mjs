// CDP-driven runtime validation for the Phase 3 viewer.
//
// Usage: node scripts/validate-viewer.mjs
//
// Assumes:
//  - The Tauri app is running with
//    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
//  - The app has scanned gta3.img + imported default.ide
//
// Captures screenshots into ./validation/ and prints a JSON summary.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertNoForbiddenPathsOrExit } from "./lib-guard.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, "../validation");
// Guard (P7-6) before anything runs: env paths seeded into the app UI
// must never point into production.
const GTA_IMG_PATH = process.env.GTA_IMG || "D:\\\\GTA\\\\GTA SAMP ORI\\\\models\\\\gta3.img";
const GTA_IDE_PATH = process.env.GTA_IDE || "D:\\\\GTA\\\\GTA SAMP ORI\\\\data\\\\default.ide";
assertNoForbiddenPathsOrExit("validate-viewer", {
  "env GTA_IMG": GTA_IMG_PATH,
  "env GTA_IDE": GTA_IDE_PATH,
});
mkdirSync(OUT_DIR, { recursive: true });

const CDP_PORT = Number(process.env.CDP_PORT || 9222);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function getTargets() {
  const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
  if (!res.ok) throw new Error(`CDP list failed: ${res.status}`);
  return res.json();
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression, awaitPromise = true) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `eval failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`,
      );
    }
    return res.result?.value;
  }

  async screenshot(name) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    const buf = Buffer.from(res.data, "base64");
    const path = resolve(OUT_DIR, name);
    writeFileSync(path, buf);
    return { path, bytes: buf.length };
  }
}

async function connect() {
  const targets = await getTargets();
  const page = targets.find((t) => t.type === "page");
  if (!page) throw new Error("No page target found");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", (e) => reject(new Error(String(e.error ?? "ws error"))), {
      once: true,
    });
  });
  const cdp = new Cdp(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  return cdp;
}

async function main() {
  const cdp = await connect();
  const report = { steps: [], network: [], screenshots: [] };

  // 0. Seed the database through the Asset Importer UI if it is still empty.
  await cdp.eval(`window.location.hash = "#/assets"`);
  await sleep(1500);
  const needsSeed = await cdp.eval(`(() => {
    const inputs = Array.from(document.querySelectorAll("input.input"));
    return inputs.length >= 2;
  })()`);
  if (needsSeed) {
    await cdp.eval(`(() => {
      const inputs = Array.from(document.querySelectorAll("input.input"));
      const img = inputs.find((i) => (i.placeholder || "").toLowerCase().includes("gta3.img"));
      const ide = inputs.find((i) => (i.placeholder || "").toLowerCase().includes("default.ide"));
      if (img) img.value = ${JSON.stringify(GTA_IMG_PATH)};
      if (ide) ide.value = ${JSON.stringify(GTA_IDE_PATH)};
      const buttons = Array.from(document.querySelectorAll("button"));
      const scan = buttons.find((b) => (b.textContent || "").trim() === "Scan IMG");
      scan?.click();
    })()`);
    for (let i = 0; i < 120; i += 1) {
      const text = await cdp.eval(`document.querySelector(".notice .notice-text")?.textContent ?? ""`);
      if (/entry tersimpan/.test(text)) break;
      await sleep(500);
    }
    report.steps.push({ step: "seeded-img" });
    await cdp.eval(`(() => {
      const inputs = Array.from(document.querySelectorAll("input.input"));
      const ide = inputs.find((i) => (i.placeholder || "").toLowerCase().includes("default.ide"));
      if (ide) ide.value = ${JSON.stringify(GTA_IDE_PATH)};
      const buttons = Array.from(document.querySelectorAll("button"));
      const imp = buttons.find((b) => (b.textContent || "").trim() === "Impor IDE");
      imp?.click();
    })()`);
    for (let i = 0; i < 60; i += 1) {
      const text = await cdp.eval(`document.querySelector(".notice .notice-text")?.textContent ?? ""`);
      if (/model/.test(text)) break;
      await sleep(500);
    }
    report.steps.push({ step: "seeded-ide" });
  }

  // 1. Navigate to the viewer route.
  await cdp.eval(`window.location.hash = "#/viewer"`);
  await sleep(1500);

  // 2. Wait for the model list to populate (scan must have happened earlier).
  let listCount = 0;
  for (let i = 0; i < 40; i += 1) {
    listCount = await cdp.eval(`document.querySelectorAll(".model-row").length`);
    if (listCount > 0) break;
    await sleep(500);
  }
  report.steps.push({ step: "list", rows: listCount });

  // 3. If the list is empty, the DB needs scanning; report and stop gracefully.
  if (listCount === 0) {
    report.steps.push({ step: "abort", reason: "no models in DB" });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  // 4. Pick a model with GLB cached if possible, else the first row. The app
  //    exposes row titles with the model name; use the dedicated data attr if
  //    available, otherwise click the first row whose title mentions a sample.
  const samples = [
    "bistrobar.dff",
    "boxkitch.dff",
    "airport_front.dff",
    "alpha_fence.dff",
    "cj_bag_det.dff",
    "bridge_1.dff",
  ];

  for (const sample of samples) {
    // Server-side filtered search: the viewer list never loads the whole table.
    await cdp.eval(`(() => {
      const input = document.querySelector(".viewer-search input");
      if (!input) return;
      input.value = ${JSON.stringify(sample.replace(".dff", ""))};
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(1100);

    const clicked = await cdp.eval(`(() => {
      const rows = Array.from(document.querySelectorAll(".model-row"));
      const needle = ${JSON.stringify(sample.replace(".dff", "").toLowerCase())};
      const row = rows.find((r) => (r.textContent || "").toLowerCase().includes(needle)) ?? rows[0];
      if (!row) return false;
      row.click();
      return true;
    })()`);
    if (!clicked) {
      report.steps.push({ step: "load", sample, error: "not found in list" });
      continue;
    }
    for (let i = 0; i < 60; i += 1) {
      const done = await cdp.eval(`(() => {
        const err = document.querySelector(".viewer-error");
        const toast = document.querySelector(".viewer-toast");
        return !!(err || (toast && !/Memuat/.test(toast.textContent || "")));
      })()`);
      if (done) break;
      await sleep(500);
    }
    await sleep(900);

    const state = await cdp.eval(`(() => {
      const canvas = document.querySelector("#app canvas");
      if (!canvas) return { canvas: false };
      const rect = canvas.getBoundingClientRect();
      return {
        canvas: true,
        width: canvas.width,
        height: canvas.height,
        cssWidth: Math.round(rect.width),
        cssHeight: Math.round(rect.height),
        selected: document.querySelector(".model-row--active .model-row-name")?.textContent ?? null,
        toast: document.querySelector(".viewer-toast")?.textContent ?? null,
        error: document.querySelector(".viewer-error")?.textContent ?? null,
        inspectorRows: document.querySelectorAll(".inspector-row").length,
        textures: document.querySelectorAll(".tex-card").length,
      };
    })()`);

    report.steps.push({ step: "load", sample, state });
    report.screenshots.push(await cdp.screenshot(`${sample.replace(".dff", "")}.png`));

    // 5. Cycle display modes and capture one wireframe screenshot per sample.
    if (sample === "bistrobar.dff") {
      const modes = ["Solid", "Wire", "Material", "BBox", "Textured"];
      for (const mode of modes) {
        await cdp.eval(`(() => {
          const btn = Array.from(document.querySelectorAll(".seg")).find((b) => b.textContent === ${JSON.stringify(
            mode,
          )});
          btn?.click();
        })()`);
        await sleep(700);
        report.screenshots.push(
          await cdp.screenshot(`bistrobar-${mode.toLowerCase()}.png`),
        );
      }
      // Camera presets: capture Iso + Front + Top.
      for (const preset of ["Front", "Top", "Iso"]) {
        await cdp.eval(`(() => {
          const btn = Array.from(document.querySelectorAll(".seg")).find((b) => b.textContent === ${JSON.stringify(
            preset,
          )});
          btn?.click();
        })()`);
        await sleep(500);
        report.screenshots.push(
          await cdp.screenshot(`bistrobar-cam-${preset.toLowerCase()}.png`),
        );
      }
    }
  }

  // 6. Offline validation: collect every non-local request from CDP events.
  for (const ev of cdp.events) {
    if (ev.method === "Network.requestWillBeSent") {
      const url = ev.params?.request?.url ?? "";
      if (!/^(data:|blob:|about:|file:|http:\/\/127\.0\.0\.1|http:\/\/localhost|ipc:|tauri:)/.test(url)) {
        report.network.push(url);
      }
    }
  }

  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error("validation failed:", err);
  process.exit(1);
});
