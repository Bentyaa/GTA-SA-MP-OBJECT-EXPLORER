// Final validation: pawn generator screenshot, offline network audit, memory.
//
// Usage: node scripts/validate-final.mjs

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, "../validation");
mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch("http://127.0.0.1:9222/json/list")).json();
  const page = list.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });

  let id = 0;
  const pending = new Map();
  const requests = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
    } else if (msg.method === "Network.requestWillBeSent") {
      requests.push(msg.params?.request?.url ?? "");
    }
  });
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const myId = ++id;
      pending.set(myId, { res, rej });
      ws.send(JSON.stringify({ id: myId, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result?.value;
  };
  const shot = async (name) => {
    const r = await send("Page.captureScreenshot", { format: "png" });
    const buf = Buffer.from(r.data, "base64");
    writeFileSync(resolve(OUT_DIR, name), buf);
    return buf.length;
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");

  const report = { pawn: null, offline: null, renderer: null, memory: null };

  // 1. Pawn generator: fill values, scroll the inspector into view, screenshot.
  await evaluate(`window.location.hash = "#/viewer"`);
  await sleep(1500);
  await evaluate(`(() => {
    const input = document.querySelector(".viewer-search input");
    if (input) { input.value = "bistrobar"; input.dispatchEvent(new Event("input", { bubbles: true })); }
  })()`);
  await sleep(1200);
  await evaluate(`document.querySelector(".model-row")?.click()`);
  await sleep(3500);

  const pawnInfo = await evaluate(`(() => {
    const grid = document.querySelector(".inspector-pawn");
    if (!grid) return { found: false };
    const inputs = Array.from(grid.querySelectorAll("input.input"));
    const vals = ["1337", "10.5", "-20.25", "30", "0", "90", "0"];
    inputs.forEach((el, i) => { if (vals[i] !== undefined) { el.value = vals[i]; el.dispatchEvent(new Event("input", { bubbles: true })); } });
    const sel = grid.querySelector("select");
    const out = {};
    for (const t of ["streamer", "samp", "player"]) {
      sel.value = t; sel.dispatchEvent(new Event("change", { bubbles: true }));
      out[t] = grid.querySelector(".pawn-output")?.textContent ?? "";
    }
    grid.scrollIntoView({ block: "end" });
    return { found: true, out };
  })()`);
  await sleep(600);
  const pawnShot = await shot("pawn-generator.png");
  report.pawn = { ...pawnInfo, shotBytes: pawnShot };

  // 2. Renderer stats + heap memory.
  report.renderer = await evaluate(`(() => {
    const canvas = document.querySelector("#app canvas");
    return canvas ? { width: canvas.width, height: canvas.height } : null;
  })()`);
  report.memory = await evaluate(`({
    jsHeapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
    jsHeapTotalMB: performance.memory ? Math.round(performance.memory.totalJSHeapSize / 1048576) : null,
    domNodes: document.querySelectorAll("*").length,
  })`);

  // 3. Offline audit: reload and watch every request URL.
  requests.length = 0;
  await send("Page.reload", { ignoreCache: false });
  await sleep(3500);
  const external = requests.filter(
    (u) => !/^(data:|blob:|about:|file:|http:\/\/127\.0\.0\.1|http:\/\/localhost|http:\/\/ipc\.localhost|ipc:|tauri:)/.test(u),
  );
  report.offline = {
    totalRequests: requests.length,
    external,
    hosts: Array.from(new Set(requests.map((u) => { try { return new URL(u).host; } catch { return u.slice(0, 40); } }))),
  };

  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error("final validation failed:", err);
  process.exit(1);
});
