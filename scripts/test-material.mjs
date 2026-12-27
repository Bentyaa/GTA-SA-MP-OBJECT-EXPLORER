// Unit tests for material slots (P7-2 texture+color, P7-3 text):
// src/studio/material.ts (validation, ARGB), src/studio/model.ts
// (clone/row round-trip, old-scene compat), src/studio/commands.ts +
// history.ts (undo/redo, multi-select apply).
//
// Usage: node scripts/test-material.mjs

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const js = buildSync({
  stdin: {
    contents: `
      export * from "./src/studio/material.ts";
      export * from "./src/studio/model.ts";
      export * from "./src/studio/commands.ts";
      export * from "./src/studio/history.ts";
    `,
    resolveDir: resolve(__dirname, ".."),
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "esm",
  target: "es2022",
}).outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const {
  MATERIAL_SIZES,
  cloneMaterials,
  colorARGBText,
  defaultTextSlot,
  escapePawnString,
  formatColorARGB,
  hasNonAscii,
  isTextSlot,
  materialSizeName,
  materialsEqual,
  nextFreeMaterialSlot,
  parseColorARGB,
  utf8ByteLength,
  validateMaterials,
  SceneDoc,
  cloneItem,
  itemFromRow,
  rowFromItem,
  AddItemsCommand,
  MaterialCommand,
  RemoveItemsCommand,
  History,
} = mod;

let passed = 0;
const failures = [];
const check = (name, ok, detail = "") => {
  if (ok) passed += 1;
  else failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
};

const mat = (slot, modelId, txdName, textureName, colorARGB) =>
  ({ slot, modelId, txdName, textureName, colorARGB });
const slots = [
  mat(2, 19379, "mattextures", "wallbrick", 0xff112233),
  mat(0, -1, "", "", 0x80ff0000),
  mat(1, 0, "", "", 0),
];

// ------------------------------------------------------------ validation
check("valid slots pass (texture, alpha, color-only)", validateMaterials(slots).length === 0,
  JSON.stringify(validateMaterials(slots)));
check("absent materials valid (old scene)", validateMaterials(undefined).length === 0 &&
  validateMaterials(null).length === 0 && validateMaterials([]).length === 0);
for (const [name, bad] of [
  ["duplicate slot", [mat(0, 1, "a", "b", 0), mat(0, 2, "a", "c", 0)]],
  ["slot 16", [mat(16, 1, "a", "b", 0)]],
  ["slot -1", [mat(-1, 1, "a", "b", 0)]],
  ["slot non-integer", [mat(0.5, 1, "a", "b", 0)]],
  ["modelId -2", [mat(0, -2, "", "", 0)]],
  ["modelId non-integer", [mat(0, 1.5, "a", "b", 0)]],
  ["empty txd", [mat(0, 100, "", "b", 0)]],
  ["empty texture", [mat(0, 100, "a", " ", 0)]],
  ["color too large", [mat(0, -1, "", "", 0x100000000)]],
  ["color negative", [mat(0, -1, "", "", -1)]],
  ["color NaN", [mat(0, -1, "", "", Number.NaN)]],
  ["control char in name", [mat(0, 100, "a\nb", "c", 0)]],
  ["17 slots", Array.from({ length: 17 }, (_, i) => mat(i % 16, -1, "", "", 0))],
]) {
  check(`invalid rejected: ${name}`, validateMaterials(bad).length > 0);
}
check("all 16 slots valid",
  validateMaterials(Array.from({ length: 16 }, (_, i) => mat(i, -1, "", "", 0))).length === 0);

// ------------------------------------------------------------------ ARGB
check("parse 0xAARRGGBB", parseColorARGB("0x80FF0000") === 0x80ff0000);
check("parse #AARRGGBB", parseColorARGB("#80ff0000") === 0x80ff0000);
check("parse #RRGGBB adds FF alpha", parseColorARGB("#112233") === 0xff112233);
check("parse bare hex", parseColorARGB("FF112233") === 0xff112233);
check("parse 0 = keep", parseColorARGB("0") === 0);
check("parse rejects junk", parseColorARGB("red") === null && parseColorARGB("0x12345") === null &&
  parseColorARGB("") === null && parseColorARGB("-1") === null);
check("format ARGB", formatColorARGB(0) === "0" && formatColorARGB(0xff112233) === "0xFF112233" &&
  formatColorARGB(0x000000ff) === "0x000000FF");
check("color text always padded", colorARGBText(0) === "0x00000000");
check("escape pawn string", escapePawnString('a"b\\c\nd') === 'a\\"b\\\\c\\nd');

// ------------------------------------------------------------- clone/sort
const cloned = cloneMaterials(slots);
check("clone sorted by slot", cloned.map((m) => m.slot).join(",") === "0,1,2");
cloned[0].colorARGB = 123;
check("clone is deep (original untouched)", slots[1].colorARGB === 0x80ff0000);
check("materialsEqual order-insensitive", materialsEqual(slots, cloneMaterials(slots)));
check("next free slot", nextFreeMaterialSlot(slots) === 3 &&
  nextFreeMaterialSlot(Array.from({ length: 16 }, (_, i) => mat(i, -1, "", "", 0))) === null &&
  nextFreeMaterialSlot([]) === 0);

// ------------------------------------------------------ scene model rows
const item = {
  instanceId: "a", instanceName: "Flower A", entryName: "flowera.dff",
  modelId: 325, modelName: "flowera", x: 1, y: 2, z: 3, rx: 0, ry: 0, rz: 90,
  sx: 1, sy: 1, sz: 1, visible: true, group: "gate", materials: cloneMaterials(slots),
};
const row = rowFromItem(item);
check("row carries materials", JSON.stringify(row.materials) === JSON.stringify(cloneMaterials(slots)));
const roundTripped = itemFromRow(row);
check("row round-trip preserves materials", materialsEqual(roundTripped.materials, slots));
roundTripped.materials[0].txdName = "changed";
check("row round-trip deep-copies", item.materials[0].txdName === "");

// Old scene row: no materials field at all (pre-P7-2 payload).
const oldRow = { ...row };
delete oldRow.materials;
const oldItem = itemFromRow(oldRow);
check("old scene without materials loads empty", Array.isArray(oldItem.materials) &&
  oldItem.materials.length === 0 && oldItem.instanceName === "Flower A");

// cloneItem (duplicate path) deep-copies materials.
const dup = cloneItem(item, "b", "Flower A 2");
dup.materials[2].textureName = "other";
check("cloneItem deep-copies materials", item.materials[2].textureName === "wallbrick" &&
  dup.instanceId === "b");

// ------------------------------------------- commands: undo/redo/multi
const doc = new SceneDoc();
const history = new History(() => {});
const itemB = { ...item, instanceId: "b", instanceName: "B", materials: [] };
const itemC = { ...item, instanceId: "c", instanceName: "C", materials: [mat(5, -1, "", "", 7)] };
history.execute(new AddItemsCommand(doc, [
  { item, index: 0 }, { item: itemB, index: 1 }, { item: itemC, index: 2 },
]));
check("add carries materials", materialsEqual(doc.get("a").materials, slots));
doc.get("a").materials[0].colorARGB = 999;
check("command copy isolated from caller item", item.materials[0].colorARGB === 0x80ff0000);
doc.get("a").materials[0].colorARGB = 0x80ff0000;

// Single-object material edit + undo/redo.
history.execute(new MaterialCommand(doc,
  [{ id: "a", before: doc.get("a").materials, after: [mat(3, -1, "", "", 0xff00ff00)] }],
  "Ubah material"));
check("material edit applied", doc.get("a").materials.length === 1 && doc.get("a").materials[0].slot === 3);
history.undo();
check("material edit undo restores slots", materialsEqual(doc.get("a").materials, slots));
history.redo();
check("material edit redo reapplies", doc.get("a").materials[0].slot === 3);
history.undo();

// Multi-select bulk apply: one command, one undo restores everyone.
const source = cloneMaterials(doc.get("a").materials);
history.execute(new MaterialCommand(doc, [
  { id: "b", before: doc.get("b").materials, after: source },
  { id: "c", before: doc.get("c").materials, after: source },
], "Terapkan material ke 2 objek"));
check("bulk apply copies to all selected",
  materialsEqual(doc.get("b").materials, slots) && materialsEqual(doc.get("c").materials, slots));
doc.get("b").materials[0].colorARGB = 1;
check("bulk copies are independent per object", doc.get("c").materials[0].colorARGB === 0x80ff0000);
doc.get("b").materials[0].colorARGB = 0x80ff0000;
history.undo();
check("bulk undo restores each previous state",
  doc.get("b").materials.length === 0 && doc.get("c").materials[0].slot === 5);
history.redo();
check("bulk redo reapplies to all", materialsEqual(doc.get("c").materials, slots));

// Remove + undo (delete path) keeps materials.
history.execute(new RemoveItemsCommand(doc, [{ item: doc.get("b"), index: 1 }]));
check("remove drops object", doc.get("b") === undefined);
history.undo();
check("remove undo restores materials", materialsEqual(doc.get("b").materials, slots));

// Merge: typing a color folds into one undo entry.
const depthBefore = history.depth().undo;
history.execute(new MaterialCommand(doc,
  [{ id: "a", before: doc.get("a").materials, after: [mat(0, -1, "", "", 0xff000001)] }],
  "Warna", "material:a:0"));
history.execute(new MaterialCommand(doc,
  [{ id: "a", before: doc.get("a").materials, after: [mat(0, -1, "", "", 0xff000002)] }],
  "Warna", "material:a:0"));
check("mergeKey folds material edits", history.depth().undo === depthBefore + 1);
history.undo();
check("merged undo returns to pre-typing slots", materialsEqual(doc.get("a").materials, slots));

// ------------------------------------------------- P7-3: text slots
{
  const txt = (slot, patch = {}) => ({ ...defaultTextSlot(slot, "Halo"), ...patch });
  check("default text slot valid + defaults",
    validateMaterials([txt(0)]).length === 0 && txt(0).materialSize === 90 &&
    txt(0).fontFace === "Arial" && txt(0).fontSize === 24 && txt(0).bold === true &&
    txt(0).fontColorARGB === 0xffffffff && txt(0).backColorARGB === 0 &&
    txt(0).textAlignment === 0 && isTextSlot(txt(0)));
  check("material sizes are the 14 OBJECT_MATERIAL_SIZE_* values",
    MATERIAL_SIZES.length === 14 && MATERIAL_SIZES[0].value === 10 &&
    MATERIAL_SIZES[13].value === 140 &&
    materialSizeName(90) === "OBJECT_MATERIAL_SIZE_256x128" &&
    materialSizeName(91) === null);
  check("mixed texture+text slots valid",
    validateMaterials([mat(0, -1, "", "", 0), txt(1), mat(2, 100, "a", "b", 0)]).length === 0);
  check("text boundary 2048 chars valid, 2049 rejected recorded",
    validateMaterials([txt(0, { text: "a".repeat(2048) })]).length === 0 &&
    validateMaterials([txt(0, { text: "a".repeat(2049) })])
      .some((e) => /2049 karakter/.test(e) && /tidak dipotong/.test(e)));
  check("text byte boundary: 1024 two-byte chars valid, 1025 rejected",
    utf8ByteLength("é".repeat(1024)) === 2048 &&
    validateMaterials([txt(0, { text: "é".repeat(1024) })]).length === 0 &&
    validateMaterials([txt(0, { text: "é".repeat(1025) })])
      .some((e) => /2050 byte/.test(e)));
  check("fontSize boundary 0/255 valid, 256/-1/non-integer rejected",
    validateMaterials([txt(0, { fontSize: 0 })]).length === 0 &&
    validateMaterials([txt(0, { fontSize: 255 })]).length === 0 &&
    validateMaterials([txt(0, { fontSize: 256 })]).some((e) => /fontSize/.test(e)) &&
    validateMaterials([txt(0, { fontSize: -1 })]).length > 0 &&
    validateMaterials([txt(0, { fontSize: 24.5 })]).length > 0);
  for (const [name, bad] of [
    ["duplicate slot across kinds", [mat(0, -1, "", "", 0), txt(0)]],
    ["unknown kind", [{ ...txt(0), kind: "hologram" }]],
    ["materialSize not a constant", [txt(0, { materialSize: 91 })]],
    ["empty fontFace", [txt(0, { fontFace: "  " })]],
    ["fontFace too long", [txt(0, { fontFace: "A".repeat(65) })]],
    ["bold non-boolean", [txt(0, { bold: 1 })]],
    ["fontColor above ARGB", [txt(0, { fontColorARGB: 0x100000000 })]],
    ["backColor negative", [txt(0, { backColorARGB: -1 })]],
    ["alignment 3", [txt(0, { textAlignment: 3 })]],
    ["control char in text", [txt(0, { text: "a\u0001b" })]],
    ["text slot 16", [txt(16)]],
  ]) {
    check(`invalid text rejected: ${name}`, validateMaterials(bad).length > 0,
      JSON.stringify(validateMaterials(bad)));
  }
  check("newline/tab/quote/backslash/percent text valid",
    validateMaterials([txt(0, { text: 'a\nb\tc "d" \\ 100%' })]).length === 0);
  check("empty text valid (clears slot content)",
    validateMaterials([txt(0, { text: "" })]).length === 0);
  check("missing text fields take defaults on clone",
    (() => {
      const cloned = cloneMaterials([{ slot: 4, kind: "text", modelId: 9, txdName: "x", textureName: "y", colorARGB: 5 }]);
      return cloned[0].text === "" && cloned[0].fontFace === "Arial" &&
        cloned[0].modelId === -1 && cloned[0].txdName === "" &&
        validateMaterials(cloned).length === 0;
    })());
  check("pre-P7-3 texture slot without kind clones as texture",
    cloneMaterials([mat(1, -1, "", "", 7)])[0].kind === "texture" &&
    materialsEqual([mat(1, -1, "", "", 7)], [{ ...mat(1, -1, "", "", 7), kind: "texture" }]));
  check("hasNonAscii", hasNonAscii("halo é") && !hasNonAscii("halo 100%"));

  // Clone/row round-trip + cloneItem with a text slot (deep copy).
  const textItem = { ...item, materials: [mat(0, -1, "", "", 0), txt(3, { text: "  spasi  " })] };
  const textRow = rowFromItem(textItem);
  const textBack = itemFromRow(textRow);
  check("row round-trip preserves text slot verbatim",
    materialsEqual(textBack.materials, textItem.materials) &&
    textBack.materials[1].text === "  spasi  ");
  const textDup = cloneItem(textItem, "z", "Dup");
  textDup.materials[1].text = "changed";
  check("cloneItem deep-copies text slot", textItem.materials[1].text === "  spasi  ");

  // Undo/redo of a text edit through MaterialCommand.
  const doc2 = new SceneDoc();
  const history2 = new History(() => {});
  history2.execute(new AddItemsCommand(doc2, [{ item: textItem, index: 0 }]));
  history2.execute(new MaterialCommand(doc2,
    [{ id: "a", before: doc2.get("a").materials, after: [txt(0, { text: "Baru", fontSize: 255 })] }],
    "Ubah teks"));
  check("text edit applied", doc2.get("a").materials[0].text === "Baru");
  history2.undo();
  check("text edit undo restores mixed slots",
    materialsEqual(doc2.get("a").materials, textItem.materials));
  history2.redo();
  check("text edit redo reapplies", doc2.get("a").materials[0].fontSize === 255);
}

if (failures.length > 0) {
  console.error(`material tests: ${passed} passed, ${failures.length} failed`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`material tests: ${passed} passed, 0 failed`);
