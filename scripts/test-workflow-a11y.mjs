// P12-6 workflow/accessibility pure-helper tests (headless).
// Usage: node scripts/test-workflow-a11y.mjs
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-workflow-a11y-test-"));
const outfile = join(tmp, "workflow-a11y.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/workflow-a11y.ts")],
  bundle: true, format: "esm", platform: "browser", target: "es2022",
  outfile, logLevel: "silent",
});
const { clampMenuPosition, clampPieCenter, nextMenuIndex, trapTabIndex, isTypingTag } =
  await import(pathToFileURL(outfile).href);

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else { failed += 1; console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`); }
}

// clampMenuPosition
const base = { width: 200, height: 300, viewportWidth: 1000, viewportHeight: 800 };
check("inside unchanged", JSON.stringify(clampMenuPosition({ ...base, x: 100, y: 100 })) === '{"x":100,"y":100}');
check("right clamped", clampMenuPosition({ ...base, x: 950, y: 100 }).x === 796);
check("bottom clamped", clampMenuPosition({ ...base, x: 100, y: 790 }).y === 496);
check("negative pinned to margin", clampMenuPosition({ ...base, x: -50, y: -50 }).x === 4);
check("oversized pins margin", clampMenuPosition({ x: 500, y: 500, width: 2000, height: 2000, viewportWidth: 1000, viewportHeight: 800 }).x === 4);
check("custom margin", clampMenuPosition({ ...base, x: 0, y: 0, margin: 12 }).x === 12);

// clampPieCenter (radius 118 + half 70 = 188 extent)
check("pie centre unchanged", clampPieCenter(500, 400, 118, 1000, 800).x === 500);
check("pie left clamped", clampPieCenter(10, 400, 118, 1000, 800).x === 188);
check("pie bottom clamped", clampPieCenter(500, 799, 118, 1000, 800).y === 612);
check("pie tiny viewport centres", clampPieCenter(10, 10, 118, 300, 200).x === 150);

// nextMenuIndex
const en = [true, false, true, true];
check("down skips disabled", nextMenuIndex(en, 0, "ArrowDown") === 2);
check("down wraps", nextMenuIndex(en, 3, "ArrowDown") === 0);
check("up wraps skips disabled", nextMenuIndex(en, 0, "ArrowUp") === 3);
check("home first enabled", nextMenuIndex([false, true, true], 2, "Home") === 1);
check("end last enabled", nextMenuIndex([true, true, false], 0, "End") === 1);
check("all disabled -1", nextMenuIndex([false, false], 0, "ArrowDown") === -1);
check("empty -1", nextMenuIndex([], -1, "ArrowDown") === -1);
check("unknown key -1", nextMenuIndex(en, 0, "x") === -1);
check("from -1 down first", nextMenuIndex(en, -1, "ArrowDown") === 0);

// trapTabIndex
check("tab next", trapTabIndex(3, 0, false) === 1);
check("tab wraps", trapTabIndex(3, 2, false) === 0);
check("shift-tab wraps", trapTabIndex(3, 0, true) === 2);
check("outside enters first", trapTabIndex(3, -1, false) === 0);
check("outside shift enters last", trapTabIndex(3, -1, true) === 2);
check("none focusable -1", trapTabIndex(0, -1, false) === -1);
check("single stays", trapTabIndex(1, 0, false) === 0);

// isTypingTag: numeric/text inputs never captured by global shortcuts
check("input typing", isTypingTag("INPUT", false));
check("textarea typing", isTypingTag("TEXTAREA", false));
check("select typing", isTypingTag("SELECT", false));
check("contenteditable typing", isTypingTag("DIV", true));
check("button not typing", !isTypingTag("BUTTON", false));
check("body not typing", !isTypingTag("BODY", false));

console.log(`workflow-a11y: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
