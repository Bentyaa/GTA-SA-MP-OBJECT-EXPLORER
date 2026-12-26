// CDP validation for the remaining Phase 3 routes and the Pawn generator.
//
// Usage: node scripts/validate-routes.mjs

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(__dirname, "../validation");
mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  const list = await (await fetch("http://127.0.0.1:9222/json/list")).json();
  const page = list.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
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
  return { send, evaluate, shot };
}

async function main() {
  const cdp = await connect();
  const report = { routes: [], pawn: null };

  // --- Texture Browser with a real TXD entry
  await cdp.evaluate(`window.location.hash = "#/textures"`);
  await sleep(1200);
  await cdp.evaluate(`(() => {
    const input = document.querySelector(".form-inline input");
    if (input) {
      input.value = "bistro.txd";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const btn = Array.from(document.querySelectorAll("button")).find((b) => (b.textContent || "").trim() === "Muat");
    btn?.click();
  })()`);
  await sleep(2500);
  report.routes.push({
    route: "textures",
    state: await cdp.evaluate(`({
      cards: document.querySelectorAll(".tex-grid .tex-card").length,
      thumbs: Array.from(document.querySelectorAll(".tex-grid .tex-thumb")).filter((e) => e.tagName === "IMG").length,
      info: document.querySelector(".result-bar")?.textContent ?? "",
    })`),
    shot: await cdp.shot("route-textures.png"),
  });

  // --- Collision Explorer with a real COL entry
  await cdp.evaluate(`window.location.hash = "#/collision"`);
  await sleep(2000);
  await cdp.evaluate(`(() => {
    const row = Array.from(document.querySelectorAll(".model-row")).find((r) => (r.textContent || "").includes("veh_mods.col"));
    row?.click();
  })()`);
  await sleep(1500);
  report.routes.push({
    route: "collision",
    state: await cdp.evaluate(`({
      rows: document.querySelectorAll(".data-table tbody tr").length,
      header: document.querySelector(".panel-hint")?.textContent ?? "",
      warning: document.querySelector(".notice--warning")?.textContent?.slice(0, 80) ?? "",
    })`),
    shot: await cdp.shot("route-collision.png"),
  });

  // --- Favorites: toggle from viewer then list
  await cdp.evaluate(`window.location.hash = "#/viewer"`);
  await sleep(1800);
  await cdp.evaluate(`(() => {
    const input = document.querySelector(".viewer-search input");
    if (input) {
      input.value = "bistrobar";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  })()`);
  await sleep(1200);
  await cdp.evaluate(`document.querySelector(".model-row")?.click()`);
  await sleep(3500);
  await cdp.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll(".inspector-actions button"))[0];
    if (btn && /Simpan|Hapus/.test(btn.textContent || "")) btn.click();
  })()`);
  await sleep(800);
  await cdp.evaluate(`window.location.hash = "#/favorites"`);
  await sleep(1500);
  report.routes.push({
    route: "favorites",
    state: await cdp.evaluate(`({
      rows: document.querySelectorAll(".data-table tbody tr").length,
      hint: document.querySelector(".panel-hint")?.textContent ?? "",
    })`),
    shot: await cdp.shot("route-favorites.png"),
  });

  // --- Settings: cache info
  await cdp.evaluate(`window.location.hash = "#/settings"`);
  await sleep(1500);
  report.routes.push({
    route: "settings",
    state: await cdp.evaluate(`({
      kvRows: document.querySelectorAll(".kv dd").length,
      cacheText: Array.from(document.querySelectorAll(".kv dd")).map((d) => d.textContent).join(" | ").slice(0, 160),
    })`),
    shot: await cdp.shot("route-settings.png"),
  });

  // --- Pawn generator: type values and verify the generated code
  await cdp.evaluate(`window.location.hash = "#/viewer"`);
  await sleep(1500);
  await cdp.evaluate(`(() => {
    const input = document.querySelector(".viewer-search input");
    if (input) {
      input.value = "bistrobar";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  })()`);
  await sleep(1200);
  await cdp.evaluate(`document.querySelector(".model-row")?.click()`);
  await sleep(3500);

  report.pawn = await cdp.evaluate(`(() => {
    const grid = document.querySelector(".inspector-pawn");
    if (!grid) return { found: false };
    const inputs = Array.from(grid.querySelectorAll("input.input"));
    const values = ["1337", "10.5", "-20.25", "30", "0", "90", "0"];
    inputs.forEach((el, i) => {
      if (values[i] !== undefined) {
        el.value = values[i];
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    const sel = grid.querySelector("select");
    const outputs = {};
    for (const target of ["streamer", "samp", "player"]) {
      if (sel) {
        sel.value = target;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
      outputs[target] = grid.querySelector(".pawn-output")?.textContent ?? "";
    }
    // Invalid input check
    inputs[0].value = "-1";
    inputs[0].dispatchEvent(new Event("input", { bubbles: true }));
    const invalid = grid.querySelector(".pawn-output")?.textContent ?? "";
    return { found: true, outputs, invalid };
  })()`);
  report.pawn.shot = await cdp.shot("pawn-generator.png");

  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

main().catch((err) => {
  console.error("route validation failed:", err);
  process.exit(1);
});
