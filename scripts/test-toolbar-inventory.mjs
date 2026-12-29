// P12-1 toolbar inventory regression (headless, structural).
// Every command of the old five-row studio toolbar must have a new
// home: header menu item, tool-rail button, settings-strip field,
// or shortcut registry entry. This checks the source wiring; real
// interaction is proven by validate-phase12-toolbar.mjs on Windows.
// Usage: node scripts/test-toolbar-inventory.mjs

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const studio = readFileSync(resolve(root, "src/views/studio.ts"), "utf8");
const shortcuts = readFileSync(resolve(root, "src/studio/shortcuts.ts"), "utf8");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

// Old toolbar command -> marker that must exist in its new home.
const INVENTORY = [
  // Row 1 gizmo/space/snap
  ["Move gizmo", 'id: "object-gizmo-move"'],
  ["Rotate gizmo", 'id: "object-gizmo-rotate"'],
  ["Scale gizmo", 'id: "object-gizmo-scale"'],
  ["Space World", 'id: "object-space-world"'],
  ["Space Local", 'id: "object-space-local"'],
  ["Snap on/off", 'id: "object-snap"'],
  ["Snap POS field", 'snapNum("POS"'],
  ["Snap ROT field", 'snapNum("ROT"'],
  ["Snap SCL field", 'snapNum("SCL"'],
  // Row 2 grid/axes/camera
  ["Grid on/off", 'id: "view-grid"'],
  ["Grid SIZE field", '"Ukuran grid"'],
  ["Grid STEP field", '"Skala grid"'],
  ["Axes on/off", 'id: "view-axes"'],
  ["Camera Front", 'setViewPreset("front")'],
  ["Camera Back", 'setCameraPreset("back")'],
  ["Camera Left", 'setCameraPreset("left")'],
  ["Camera Right", 'setViewPreset("right")'],
  ["Camera Top", 'setViewPreset("top")'],
  ["Camera Bottom", 'setCameraPreset("bottom")'],
  ["Camera Iso", 'setCameraPreset("iso")'],
  ["Fit F", "frameSelection()"],
  // Row 3 actions
  ["Undo", 'id: "edit-undo"'],
  ["Redo", 'id: "edit-redo"'],
  ["Duplikat", "duplicateSelection"],
  ["Salin", "copySelection()"],
  ["Tempel count", 'id: "edit-paste"'],
  ["Tempel di Kamera", 'pasteClipboard("at-camera")'],
  ["Template", "openTemplatesDialog"],
  ["Box Select", 'id: "select-box"'],
  ["Circle Select", 'id: "select-circle"'],
  ["Ukur", 'id: "select-measure"'],
  ["Group", "groupSelection()"],
  ["Ungroup", "ungroupSelection"],
  ["Hapus confirm", "deleteSelectionWithConfirm"],
  ["Kunci", "lockSelection"],
  ["Pintasan", "openShortcutsDialog"],
  ["Riwayat", '"Riwayat Undo/Redo"'],
  ["Scenes", "openSceneManager"],
  ["Baru", "newSceneFlow"],
  ["Simpan", "saveScene()"],
  ["Save As", "saveSceneAs"],
  ["Import Pawn", "openImportDialog"],
  ["RemoveBuilding count", 'id: "add-remove-building"'],
  ["Penanda RB", 'id: "view-rb-markers"'],
  ["Cek Scene", "openSceneCheckDialog"],
  ["Export Pawn", 'id: "file-export"'],
  // Row 4 arrange/surface
  ["Tata axis field", '"Sumbu penataan"'],
  ["Align mode field", '"Mode align"'],
  ["Align", "alignSelection"],
  ["Distribute", "distributeSelection"],
  ["Mirror", "mirrorSelection"],
  ["Array", "arraySelectionFlow"],
  ["Turunkan ke Permukaan", "dropSelectionToSurface"],
  ["Snap Permukaan", 'id: "object-surface-snap"'],
  // Row 5 environment
  ["Bookmark select", '"Bookmark kamera"'],
  ["Ke Bookmark", '"Ke Bookmark"'],
  ["+ Bookmark", '"+ Bookmark"'],
  ["Hapus Bookmark", '"Hapus Bookmark"'],
  ["Lompat fields", '"data-jump-field"'],
  ["Lompat button", "jumpFromFields()"],
  ["Grid Ikuti Kamera", 'id: "view-grid-follow"'],
  ["Autosave", 'id: "file-autosave"'],
  ["Draft status", "draft ${formatTimestamp(lastAutosavedAt)}"],
];
for (const [name, marker] of INVENTORY) {
  check(`inventory: ${name}`, studio.includes(marker), marker);
}

// Old five-row toolbar is gone; one settings strip remains.
check("no row1..row5 toolbar rows", !/replace\(toolbar, row1/.test(studio));
check("settings strip present", studio.includes('data-settings-strip'));
check("strip replaces toolbar content once", studio.includes("replace(toolbar, strip)"));
check("no duplicate Transform rail button", !studio.includes("Transform — Move gizmo"));
check("Grab rail button", studio.includes("Grab (G)"));
check("tool rail active sync", studio.includes("syncToolRail"));
check("menu checked state refresh", studio.includes("refreshMenuStates"));
check("menu aria-expanded", studio.includes('"aria-expanded"'));
check("Add Asset panel kept", studio.includes('"Add Asset"') && studio.includes("leftPane"));

// Shortcut registry still single source and covers core commands.
for (const id of ["undo", "redo", "copy", "paste-in-place", "duplicate", "delete", "toggle-lock", "box-select-mode", "circle-select-mode"]) {
  check(`shortcut registry: ${id}`, shortcuts.includes(`id: "${id}"`) || shortcuts.includes(`"${id}"`));
}

console.log(`toolbar-inventory: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
