// P10-2 copy-paste antar scene + P10-3 box select (logika murni).
// Headless: src/studio/clipboard.ts + box-select.ts + commands/model.
// Perilaku WebView2 nyata dibuktikan scripts/validate-clipboard-box.mjs
// di Windows — tidak diklaim di sini.
//
// Usage: node scripts/test-clipboard-box.mjs

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-clipboard-box-test-"));
const entry = join(tmp, "entry.ts");
writeFileSync(
  entry,
  [
    `export * from ${JSON.stringify(resolve(__dirname, "../src/studio/clipboard.ts"))};`,
    `export * from ${JSON.stringify(resolve(__dirname, "../src/studio/box-select.ts"))};`,
    `export { SceneDoc, newInstanceId } from ${JSON.stringify(resolve(__dirname, "../src/studio/model.ts"))};`,
    `export { AddItemsCommand } from ${JSON.stringify(resolve(__dirname, "../src/studio/commands.ts"))};`,
    `export { History } from ${JSON.stringify(resolve(__dirname, "../src/studio/history.ts"))};`,
    `export { orbitMouseButtons } from ${JSON.stringify(resolve(__dirname, "../src/studio/viewport.ts"))};`,
  ].join("\n"),
);
const outfile = join(tmp, "bundle.mjs");
buildSync({
  entryPoints: [entry],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "silent",
});
const m = await import(pathToFileURL(outfile).href);

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name} ${detail}`);
  }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

function item(patch = {}) {
  return {
    instanceId: patch.instanceId ?? m.newInstanceId(),
    instanceName: "bistrobar",
    entryName: "bistrobar.dff",
    modelId: 1234,
    modelName: "bistrobar",
    x: 10, y: 20, z: 5, rx: 0, ry: 0, rz: 90,
    sx: 1, sy: 1, sz: 1,
    visible: true, locked: false, group: "Group 1",
    materials: [{ slot: 0, kind: "texture", modelId: 0, txdName: "x", textureName: "y", colorARGB: 0xffffffff }],
    ...patch,
  };
}

// --- serialize: locked dilewati, anchor centroid, relatif benar
const a = item({ instanceName: "A", x: 0, y: 0, z: 0 });
const b = item({ instanceName: "B", x: 10, y: 20, z: 4, group: "Group 1", visible: false });
const locked = item({ instanceName: "L", x: 99, locked: true });
const copied = m.serializeClipboard([a, b, locked]);
check("copy 2 dari 3", copied.copied === 2 && copied.skippedLocked === 1);
check("payload format", copied.payload.format === "gtoe-object-clipboard" && copied.payload.version === 1);
check("anchor centroid", near(copied.payload.anchor.x, 5) && near(copied.payload.anchor.y, 10) && near(copied.payload.anchor.z, 2));
check("relatif A", near(copied.payload.items[0].relX, -5) && near(copied.payload.items[0].relY, -10));
check("grup+visibility utuh", copied.payload.items[1].group === "Group 1" && copied.payload.items[1].visible === false);
const empty = m.serializeClipboard([locked]);
check("semua terkunci payload null", empty.payload === null && empty.skippedLocked === 1);
check("kosong payload null", m.serializeClipboard([]).payload === null);

// --- deep copy material: edit sumber tidak mengubah payload
a.materials[0].textureName = "berubah";
check("material deep-copy", copied.payload.items[0].materials[0].textureName === "y");

// --- parse payload (fondasi template P10-11)
const parsed = m.parseClipboardPayload(JSON.parse(JSON.stringify(copied.payload)));
check("parse roundtrip", parsed !== null && parsed.items.length === 2);
check("parse format salah ditolak", m.parseClipboardPayload({ format: "lain", version: 1, anchor: { x: 0, y: 0, z: 0 }, items: [{}] }) === null);
check("parse angka NaN ditolak", m.parseClipboardPayload({ ...copied.payload, anchor: { x: NaN, y: 0, z: 0 } }) === null);
check("parse items kosong ditolak", m.parseClipboardPayload({ ...copied.payload, items: [] }) === null);

// --- paste in place persis, nama unik, id baru, tidak terkunci
let seq = 0;
const pasted = m.buildPasteItems(copied.payload, {
  mode: "in-place",
  takenNames: ["A", "B"],
  newId: () => `paste-${(seq += 1)}`,
});
check("paste in place posisi persis", pasted[0].x === 0 && pasted[1].x === 10 && pasted[1].y === 20 && pasted[1].z === 4);
check("paste nama unik", pasted[0].instanceName === "A 2" && pasted[1].instanceName === "B 2");
check("paste id baru+terbuka", pasted[0].instanceId === "paste-1" && pasted.every((i) => !i.locked));
check("paste grup utuh", pasted.every((i) => i.group === "Group 1"));
pasted[0].materials[0].textureName = "tempel";
check("paste material tidak berbagi", copied.payload.items[0].materials[0].textureName === "y");

// --- paste at camera: anchor di target, relatif utuh
const atCam = m.buildPasteItems(copied.payload, {
  mode: "at-camera",
  cameraTarget: { x: 100, y: 200, z: 30 },
  takenNames: [],
  newId: () => m.newInstanceId(),
});
check("paste kamera A", near(atCam[0].x, 95) && near(atCam[0].y, 190) && near(atCam[0].z, 28));
check("paste kamera B", near(atCam[1].x, 105) && near(atCam[1].y, 210) && near(atCam[1].z, 32));
check("paste kamera jarak relatif utuh", near(atCam[1].x - atCam[0].x, 10) && near(atCam[1].y - atCam[0].y, 20));

// --- clipboard internal bertahan + deep copy saat set/get
m.clearClipboard();
check("clipboard awal kosong", m.clipboardCount() === 0 && m.getClipboard() === null);
m.setClipboard(copied.payload);
check("clipboard terisi", m.clipboardCount() === 2);
const got = m.getClipboard();
got.items[0].x = 777;
check("getClipboard deep copy", m.getClipboard().items[0].x === 0);
m.clearClipboard();
check("clipboard dibersihkan", m.clipboardCount() === 0);

// --- satu undo membatalkan seluruh paste (command nyata)
const doc = new m.SceneDoc();
doc.items = [item({ instanceName: "Asli" })];
const history = new m.History(() => {});
const entries = pasted.map((it, i) => ({ item: it, index: 1 + i }));
history.execute(new m.AddItemsCommand(doc, entries));
check("paste masuk doc", doc.items.length === 3);
history.undo();
check("satu undo batalkan paste", doc.items.length === 1 && doc.items[0].instanceName === "Asli");
history.redo();
check("redo paste kembali", doc.items.length === 3);

// --- box select: rect normalisasi + kriteria pivot
const rect = m.normalizeRect(100, 80, 20, 10);
check("rect ternormalisasi", rect.left === 20 && rect.right === 100 && rect.top === 10 && rect.bottom === 80);
check("titik di dalam", m.pointInRect(20, 10, rect) && m.pointInRect(100, 80, rect));
check("titik di luar", !m.pointInRect(101, 50, rect) && !m.pointInRect(50, 9, rect));
const pivots = [
  { id: "dalam", x: 50, y: 50, locked: false, visible: true },
  { id: "luar", x: 500, y: 50, locked: false, visible: true },
  { id: "terkunci", x: 60, y: 60, locked: true, visible: true },
  { id: "sembunyi", x: 70, y: 70, locked: false, visible: false },
  { id: "belakang", x: null, y: null, locked: false, visible: true },
  { id: "tepi", x: 100, y: 80, locked: false, visible: true },
];
const boxed = m.boxSelectIds(pivots, rect);
check("box tepat pivot dalam", JSON.stringify(boxed) === JSON.stringify(["dalam", "tepi"]), JSON.stringify(boxed));
check("box replace", JSON.stringify(m.combineBoxSelection(["lama"], boxed, false)) === JSON.stringify(boxed));
check(
  "box additive union tanpa duplikat",
  JSON.stringify(m.combineBoxSelection(["dalam", "lama"], boxed, true)) ===
    JSON.stringify(["dalam", "lama", "tepi"]),
);

// --- performa kriteria 5.000 pivot
const many = Array.from({ length: 5000 }, (_, i) => ({
  id: `o${i}`, x: i % 1000, y: Math.floor(i / 5), locked: i % 97 === 0, visible: true,
}));
const t0 = performance.now();
const manyBoxed = m.boxSelectIds(many, m.normalizeRect(0, 0, 500, 500));
const elapsed = performance.now() - t0;
check("box 5000 hasil masuk akal", manyBoxed.length > 1000, String(manyBoxed.length));
check("box 5000 cepat", elapsed < 50, `${elapsed.toFixed(2)}ms`);

// --- tombol mouse mode box: kiri mati, kanan pan tetap
const boxButtons = m.orbitMouseButtons(false, true);
check("box kiri mati", boxButtons.LEFT === "none");
check("box kanan pan", boxButtons.RIGHT === "pan" && boxButtons.MIDDLE === "rotate");
check("normal kiri rotate lagi", m.orbitMouseButtons(false, false).LEFT === "rotate");

console.log(`test-clipboard-box: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
