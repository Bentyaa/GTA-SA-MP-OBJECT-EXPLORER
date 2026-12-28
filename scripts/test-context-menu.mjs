// Blender B4 context menu model tests (pure, headless).
// Usage: node scripts/test-context-menu.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-context-menu-test-"));
const outfile = join(tmp, "context-menu.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/context-menu.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "silent",
});
const { buildContextMenu, isContextMenuClick } = await import(
  pathToFileURL(outfile).href
);

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const ids = (m) => m.items.map((i) => i.id);
const byId = (m, id) => m.items.find((i) => i.id === id);

// Locked: only safe items, all enabled, no mutation ids at all.
const locked = buildContextMenu({ lockedId: "a", selectedIds: [] });
check("locked kind", locked.kind === "locked");
check("locked items exact", JSON.stringify(ids(locked)) ===
  JSON.stringify(["unlock", "focus", "properties"]), ids(locked).join(","));
check("locked no mutation items",
  !ids(locked).some((id) => ["delete", "move", "rotate", "scale", "hide", "lock", "rename", "duplicate-grab", "move-collection"].includes(id)));
check("locked items enabled", locked.items.every((i) => i.enabled));

// Empty area / no selection.
const empty = buildContextMenu({ selectedIds: [] });
check("empty kind", empty.kind === "empty");
check("empty offers add/select-all/frame/properties",
  ["add-asset", "select-all", "frame-all", "properties"].every((id) => ids(empty).includes(id)));
check("empty no delete/move", !ids(empty).includes("delete") && !ids(empty).includes("move"));

// Single selection, grouped + visible.
const single = buildContextMenu({
  selectedIds: ["a"], groupedSelectedCount: 1, anySelectedVisible: true,
});
check("single kind", single.kind === "single");
check("single full item set",
  ["move", "rotate", "scale", "duplicate-grab", "rename", "move-collection",
   "join-group", "separate", "hide", "lock", "focus", "properties", "delete"]
    .every((id) => ids(single).includes(id)), ids(single).join(","));
check("single rename enabled", byId(single, "rename").enabled === true);
check("single join disabled (min 2)", byId(single, "join-group").enabled === false);
check("single separate enabled when grouped", byId(single, "separate").enabled === true);
check("single hide label", byId(single, "hide").label === "Hide");
check("delete danger + shortcut X",
  byId(single, "delete").danger === true && byId(single, "delete").shortcut === "X");

// Single ungrouped + hidden: separate disabled, Show label.
const singleHidden = buildContextMenu({
  selectedIds: ["a"], groupedSelectedCount: 0, anySelectedVisible: false,
});
check("ungrouped separate disabled", byId(singleHidden, "separate").enabled === false);
check("all hidden shows Show label", byId(singleHidden, "hide").label.includes("Show"));

// Many selection.
const many = buildContextMenu({
  selectedIds: ["a", "b", "c"], groupedSelectedCount: 2, anySelectedVisible: true,
});
check("many kind + title count", many.kind === "many" && many.title.includes("3"));
check("many rename disabled", byId(many, "rename").enabled === false);
check("many join enabled", byId(many, "join-group").enabled === true);

// Locked wins over a selection (clicked locked object).
const lockedOverSelection = buildContextMenu({ lockedId: "z", selectedIds: ["a", "b"] });
check("locked click wins over selection", lockedOverSelection.kind === "locked");

// Right-click vs right-drag threshold.
check("click same point", isContextMenuClick({ x: 10, y: 10 }, { x: 10, y: 10 }) === true);
check("click within 4px", isContextMenuClick({ x: 10, y: 10 }, { x: 13, y: 12 }) === true);
check("drag beyond threshold no menu", isContextMenuClick({ x: 10, y: 10 }, { x: 60, y: 10 }) === false);
check("no pointerdown no menu", isContextMenuClick(null, { x: 0, y: 0 }) === false);

console.log(`\ntest-context-menu: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
