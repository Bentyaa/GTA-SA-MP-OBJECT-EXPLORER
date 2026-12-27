// Shared helpers for the Phase 5 Windows validation scripts.
//
// Only Node builtins + global fetch/WebSocket. No new dependencies.
//
// Exit-code convention shared by every validate-*.mjs / ide-coverage script:
//   0  validation ran and passed
//   1  validation ran and found failures / mismatches
//   2  prerequisite missing (CDP unreachable, pawncc absent, wrong OS,
//      forbidden path, bad arguments) — nothing was validated and no
//      success report is written in this case.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const VALIDATION_DIR = resolve(REPO_ROOT, "validation");

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Error for a missing prerequisite: caller prints it and exits 2. */
export class PrereqError extends Error {
  constructor(message) {
    super(message);
    this.name = "PrereqError";
    this.exitCode = 2;
  }
}

/**
 * Minimal flag parser.
 * spec: { "flag-name": { type: "string"|"number"|"boolean", default, env } }
 * Supports --flag value, --flag=value, --flag (boolean), --help / -h.
 * Unknown flags and missing values are PrereqError (exit 2), never ignored.
 */
export function parseFlags(argv, spec, usage) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(usage);
    process.exit(0);
  }
  const out = {};
  for (const [name, def] of Object.entries(spec)) {
    let value = def.default;
    if (def.env && process.env[def.env] !== undefined && process.env[def.env] !== "") {
      value = def.type === "number" ? Number(process.env[def.env]) : process.env[def.env];
      if (def.type === "boolean") value = !/^(0|false|no)$/i.test(process.env[def.env]);
    }
    out[name] = value;
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      throw new PrereqError(`Argumen tidak dikenal: ${arg}\n\n${usage}`);
    }
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    const def = spec[name];
    if (!def) throw new PrereqError(`Flag tidak dikenal: --${name}\n\n${usage}`);
    if (def.type === "boolean") {
      out[name] = eq === -1 ? true : !/^(0|false|no)$/i.test(arg.slice(eq + 1));
    } else {
      const raw = eq === -1 ? argv[++i] : arg.slice(eq + 1);
      if (raw === undefined || raw === "") {
        throw new PrereqError(`Flag --${name} butuh nilai.\n\n${usage}`);
      }
      out[name] = def.type === "number" ? Number(raw) : raw;
      if (def.type === "number" && !Number.isFinite(out[name])) {
        throw new PrereqError(`Flag --${name} harus angka, dapat: ${raw}`);
      }
    }
  }
  return out;
}

/** Flag spec fragment every CDP script shares. */
export const CDP_FLAG_SPEC = {
  "cdp-host": { type: "string", default: "127.0.0.1", env: "CDP_HOST" },
  "cdp-port": { type: "number", default: 9222, env: "CDP_PORT" },
};

export const CDP_USAGE = `  --cdp-host <host>   Host CDP WebView2 (default 127.0.0.1, env CDP_HOST)
  --cdp-port <port>   Port CDP WebView2 (default 9222, env CDP_PORT)

Prasyarat CDP: aplikasi Tauri berjalan di Windows dengan
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
Bila CDP tidak terjangkau script berhenti dengan exit 2 dan TIDAK menulis
laporan sukses.`;

export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: res, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
    ws.addEventListener("close", () => {
      for (const { reject } of this.pending.values()) reject(new Error("Koneksi CDP tertutup"));
      this.pending.clear();
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej });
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
      const detail =
        res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "unknown";
      throw new Error(`eval gagal: ${detail}`);
    }
    return res.result?.value;
  }

  /**
   * Call a Tauri command through window.__TAURI_INTERNALS__.invoke.
   * Backend errors are rethrown as Error with the backend message preserved.
   */
  async invoke(cmd, args = {}) {
    return this.eval(`(async () => {
      const inv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
      if (typeof inv !== "function") {
        throw new Error("__TAURI_INTERNALS__.invoke tidak tersedia — halaman ini bukan WebView aplikasi Tauri (atau versi Tauri berubah).");
      }
      try {
        return await inv(${JSON.stringify(cmd)}, ${JSON.stringify(args)});
      } catch (e) {
        throw new Error("invoke " + ${JSON.stringify(cmd)} + " gagal: " +
          (e && e.message ? e.message : JSON.stringify(e)));
      }
    })()`);
  }

  async screenshot(absPath) {
    const res = await this.send("Page.captureScreenshot", { format: "png" });
    const buf = Buffer.from(res.data, "base64");
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, buf);
    return { file: absPath, bytes: buf.length };
  }

  async mouse(type, x, y, extra = {}) {
    await this.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
  }

  /** Real mouse drag: hover, press, interpolated moves, release. */
  async drag(fromX, fromY, toX, toY, steps = 10) {
    await this.mouse("mouseMoved", fromX, fromY, { button: "none" });
    await sleep(150);
    await this.mouse("mousePressed", fromX, fromY, { button: "left", buttons: 1, clickCount: 1 });
    await sleep(100);
    for (let i = 1; i <= steps; i += 1) {
      const x = fromX + ((toX - fromX) * i) / steps;
      const y = fromY + ((toY - fromY) * i) / steps;
      await this.mouse("mouseMoved", x, y, { button: "left", buttons: 1 });
      await sleep(35);
    }
    await this.mouse("mouseReleased", toX, toY, { button: "left", buttons: 0, clickCount: 1 });
    await sleep(350);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // already closed
    }
  }
}

/**
 * Connect to the running app's WebView2 over CDP.
 * Any failure is a PrereqError (exit 2) with setup instructions.
 */
export async function connectCdp({ host = "127.0.0.1", port = 9222, timeoutMs = 4000 } = {}) {
  const hint =
    `CDP tidak terjangkau di http://${host}:${port}. Jalankan aplikasi Tauri di Windows dengan\n` +
    `  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=${port}\n` +
    `lalu ulangi. Tidak ada validasi yang dijalankan dan tidak ada laporan yang ditulis.`;
  let targets;
  try {
    const res = await fetch(`http://${host}:${port}/json/list`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    targets = await res.json();
  } catch (error) {
    throw new PrereqError(`${hint}\nPenyebab: ${error?.message ?? error}`);
  }
  const page = Array.isArray(targets) ? targets.find((t) => t.type === "page") : null;
  if (!page?.webSocketDebuggerUrl) {
    throw new PrereqError(`${hint}\nPenyebab: tidak ada page target pada daftar CDP.`);
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  try {
    await new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error("timeout membuka WebSocket CDP")), timeoutMs);
      ws.addEventListener("open", () => { clearTimeout(timer); res(); }, { once: true });
      ws.addEventListener("error", (e) => {
        clearTimeout(timer);
        rej(new Error(String(e?.error ?? e?.message ?? "ws error")));
      }, { once: true });
    });
  } catch (error) {
    throw new PrereqError(`${hint}\nPenyebab: ${error?.message ?? error}`);
  }
  const cdp = new Cdp(ws);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  return cdp;
}

/** Try CDP without failing: returns null when unreachable (for optional-CDP scripts). */
export async function tryConnectCdp(opts) {
  try {
    return await connectCdp(opts);
  } catch {
    return null;
  }
}

export async function waitFor(cdp, expression, timeoutMs = 30000, label = expression) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await cdp.eval(expression);
      if (value) return value;
    } catch {
      // keep polling while the view boots
    }
    await sleep(250);
  }
  throw new Error(`timeout menunggu ${label} (${timeoutMs} ms)`);
}

/** Navigate to #/studio and wait for the debug hook + canvas. */
export async function gotoStudio(cdp) {
  await cdp.eval(`window.location.hash = "#/studio"`);
  await waitFor(
    cdp,
    `Boolean(window.__objectExplorerStudio && window.__objectExplorerStudio.ready())`,
    20000,
    "debug hook __objectExplorerStudio",
  );
  await waitFor(
    cdp,
    `document.querySelector(".studio-canvas-host canvas") !== null`,
    10000,
    "canvas studio",
  );
  await sleep(600);
}

export function writeJson(absPath, data) {
  mkdirSync(dirname(absPath), { recursive: true });
  writeFileSync(absPath, `${JSON.stringify(data, null, 2)}\n`);
  return absPath;
}

/**
 * Standard main() wrapper: PrereqError -> stderr + exit 2, other errors ->
 * stderr + exit 1. The wrapped function returns the exit code (0/1).
 */
export async function runMain(label, fn) {
  try {
    const code = await fn();
    process.exit(code ?? 0);
  } catch (error) {
    if (error instanceof PrereqError || error?.exitCode === 2) {
      console.error(`[${label}] PRASYARAT TIDAK TERPENUHI (exit 2): ${error.message}`);
      process.exit(2);
    }
    console.error(`[${label}] GAGAL: ${error?.stack ?? error}`);
    process.exit(1);
  }
}
