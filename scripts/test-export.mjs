// Headless tests for P0-1 export overwrite dialog logic
// (src/lib/export-file.ts) with stubbed DOM/modal: choices are queued,
// attempts simulate the backend contract (conflict/written).
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const stub = {
  name: "stub-ui",
  setup(build) {
    build.onResolve({ filter: /ui\/(dom|modal)(\.ts)?$/ }, (args) => ({ path: args.path.split("/").pop().replace(/\.ts$/,""), namespace: "stub" }));
    build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
      contents: args.path === "dom"
        ? `export const el = (tag, attrs, ...kids) => ({ tag, attrs, kids });`
        : `
          export const queue = [];
          export function openModal(opts) {
            const choice = queue.shift();
            const btn = (opts.actions ?? []).find((a) => a.attrs.text === choice);
            queueMicrotask(() => btn?.attrs.onclick());
            return { close() {}, root: null };
          }
          export async function promptText() { return queue.shift() ?? null; }
        `,
      loader: "js",
    }));
  },
};
const js = (await build({
  stdin: {
    contents: `export * from "./src/lib/export-file.ts"; export { queue } from "./src/ui/modal.ts";`,
    resolveDir: resolve(__dirname, ".."),
    loader: "ts",
  },
  bundle: true, write: false, format: "esm", target: "es2022", plugins: [stub],
})).outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const { exportWithOverwriteDialog, queue } = mod;

let passed = 0; const failures = [];
const check = (name, ok, detail = "") => { if (ok) passed += 1; else failures.push(`${name} ${detail}`); };
const conflict = (name) => ({ status: "conflict", path: `/x/${name}`, fileName: name, existingSize: 3, existingModifiedMs: 42 });
const written = (name) => ({ status: "written", path: `/x/${name}`, fileName: name, existingSize: null, existingModifiedMs: null });

// 1 no conflict: direct write, no dialog
queue.length = 0;
check("direct", (await exportWithOverwriteDialog("a.pwn", async (n) => written(n))) === "/x/a.pwn");
// 5 cancel: null, only one attempt, no overwrite call
let calls = [];
queue.push("Batal");
check("cancel", (await exportWithOverwriteDialog("a.pwn", async (n, ow) => { calls.push(ow); return conflict(n); })) === null && calls.length === 1 && calls[0] === false);
// 3 Timpa: second attempt overwrite with fingerprint
calls = [];
queue.push("Timpa");
const p = await exportWithOverwriteDialog("a.pwn", async (n, ow, sz, ms) => {
  calls.push([ow, sz, ms]); return ow ? written(n) : conflict(n);
});
check("overwrite", p === "/x/a.pwn" && calls[1][0] === true && calls[1][1] === 3 && calls[1][2] === 42);
// 4+6 rename, new name collides, rename again succeeds
queue.push("Simpan dengan nama baru", "b.pwn", "Simpan dengan nama baru", "c.pwn");
const seen = [];
const p2 = await exportWithOverwriteDialog("a.pwn", async (n) => { seen.push(n); return n === "c.pwn" ? written(n) : conflict(n); });
check("rename-collide-rename", p2 === "/x/c.pwn" && seen.join() === "a.pwn,b.pwn,c.pwn", seen.join());
// rename prompt cancelled: null
queue.push("Simpan dengan nama baru", null);
check("rename-cancel", (await exportWithOverwriteDialog("a.pwn", async (n) => conflict(n))) === null);

console.log(`export tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`FAIL ${f}`);
process.exit(failures.length ? 1 : 0);
