// Layout panel yang bisa diatur: logika murni src/ui/layout.ts
// (bawaan, clamp batas, parse/normalisasi simpanan rusak) + wiring
// statis shell/studio/CSS (handle seret, collapse, reset, min-height
// daftar asset). Render WebView2 nyata tidak dibuktikan di sini.
//
// Usage: node scripts/test-layout.mjs

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const tmp = mkdtempSync(join(tmpdir(), "gtoe-layout-test-"));
const outfile = join(tmp, "layout.mjs");
buildSync({
  entryPoints: [resolve(root, "src/ui/layout.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "silent",
});
const layout = await import(pathToFileURL(outfile).href);

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name} ${detail}`);
  }
}

check("bawaan sidebar 232", layout.DEFAULT_LAYOUT.sidebarWidth === 232);
check("bawaan tidak collapsed", layout.DEFAULT_LAYOUT.sidebarCollapsed === false);
check(
  "clamp bawah",
  layout.clampLayoutValue("studioLeftWidth", 10) ===
    layout.LAYOUT_LIMITS.studioLeftWidth.min,
);
check(
  "clamp atas",
  layout.clampLayoutValue("studioRightWidth", 99999) ===
    layout.LAYOUT_LIMITS.studioRightWidth.max,
);
check(
  "clamp NaN ke bawaan",
  layout.clampLayoutValue("sidebarWidth", Number.NaN) ===
    layout.DEFAULT_LAYOUT.sidebarWidth,
);
check("parse kosong = bawaan", layout.parseLayout(null).studioLeftWidth === 286);
check(
  "parse rusak = bawaan",
  layout.parseLayout("{bukan json").studioRightWidth === 356,
);
const parsed = layout.parseLayout(
  JSON.stringify({ sidebarCollapsed: true, studioCustomHeight: 99999, asing: 1 }),
);
check("parse collapsed", parsed.sidebarCollapsed === true);
check(
  "parse clamp tersimpan",
  parsed.studioCustomHeight === layout.LAYOUT_LIMITS.studioCustomHeight.max,
);
check(
  "normalisasi bukan objek",
  layout.normalizeLayout("x").sidebarWidth === 232,
);

// Wiring statis: fitur harus benar-benar terpasang di shell & studio.
const shell = readFileSync(resolve(root, "src/ui/shell.ts"), "utf8");
const studio = readFileSync(resolve(root, "src/views/studio.ts"), "utf8");
const css = readFileSync(resolve(root, "src/styles/theme.css"), "utf8");
check("shell tombol collapse", shell.includes("sidebar-collapse-btn"));
check("shell handle lebar", shell.includes("sidebar-resize-handle"));
check("shell reset layout", shell.includes("resetLayoutButton"));
check("shell simpan layout", shell.includes("saveLayout(layout)"));
check("studio handle kiri", studio.includes('"Lebar panel kiri"'));
check("studio handle kanan", studio.includes('"Lebar panel kanan"'));
check("studio split kiri", studio.includes('"Tinggi Add Asset / Model Custom"'));
check("studio split kanan", studio.includes('"Tinggi Outliner / Properties"'));
check("studio menu reset", studio.includes('"Reset Layout Panel"'));
check("studio dengar reset shell", studio.includes("LAYOUT_RESET_EVENT"));
check("css sidebar collapsed ikon", css.includes(".shell--sidebar-collapsed .nav-item span"));
check("css handle seret", css.includes(".layout-resize-handle--x"));
check("css daftar asset min-height", css.includes(".studio-lib-list { min-height: 120px; }"));
check("css add asset tidak kejepit", css.includes(".studio-add-asset"));

console.log(`test-layout: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
