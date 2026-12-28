// P10-11 group templates/prefabs (logika murni).
// Headless: src/studio/templates.ts di atas model clipboard P10-2
// yang sama persis + commands/model/history nyata untuk satu undo.
// Persisten lintas sesi dibuktikan backend Rust (templates.rs) dan
// scripts/validate-templates.mjs di Windows — tidak diklaim di sini.
//
// Usage: node scripts/test-templates.mjs

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-templates-test-"));
const entry = join(tmp, "entry.ts");
writeFileSync(
  entry,
  [
    `export * from ${JSON.stringify(resolve(__dirname, "../src/studio/templates.ts"))};`,
    `export { CLIPBOARD_FORMAT, CLIPBOARD_VERSION } from ${JSON.stringify(resolve(__dirname, "../src/studio/clipboard.ts"))};`,
    `export { SceneDoc, newInstanceId } from ${JSON.stringify(resolve(__dirname, "../src/studio/model.ts"))};`,
    `export { AddItemsCommand } from ${JSON.stringify(resolve(__dirname, "../src/studio/commands.ts"))};`,
    `export { History } from ${JSON.stringify(resolve(__dirname, "../src/studio/history.ts"))};`,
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
const SEP = "\u001f";

function item(patch = {}) {
  return {
    instanceId: patch.instanceId ?? m.newInstanceId(),
    instanceName: "Gate",
    entryName: "bar_gatebar01.dff",
    modelId: 966,
    modelName: "bar_gatebar01",
    x: 10, y: 20, z: 5, rx: 0, ry: 0, rz: 90,
    sx: 1, sy: 1, sz: 1,
    visible: true, locked: false, group: `Rumah${SEP}Dapur`,
    materials: [{ slot: 0, kind: "texture", modelId: 0, txdName: "x", textureName: "y", colorARGB: 0xffffffff }],
    ...patch,
  };
}

// --- nama template
check("nama kosong ditolak", "error" in m.validateTemplateName("   "));
check("nama >80 ditolak", "error" in m.validateTemplateName("a".repeat(81)));
check("nama kontrol ditolak", "error" in m.validateTemplateName("a\u0007b"));
check("nama di-trim", m.validateTemplateName("  Gerbang  ").name === "Gerbang");
const existing = [{ id: 1, name: "Gerbang", payloadJson: "{}", objectCount: 1, createdAt: "", updatedAt: "" }];
check("nama duplikat nocase terdeteksi", m.templateNameTaken("gerbang", existing));
check("nama sendiri dikecualikan", !m.templateNameTaken("Gerbang", existing, 1));
check("nama baru bebas", !m.templateNameTaken("Baru", existing));

// --- serialize: model clipboard yang sama, terkunci dilewati
const a = item({ instanceName: "A", x: 0, y: 0, z: 0 });
const b = item({ instanceName: "B", x: 10, y: 20, z: 4, group: `Rumah${SEP}Dapur${SEP}Meja`, visible: false });
const locked = item({ instanceName: "L", x: 99, locked: true });
const ser = m.serializeTemplate([a, b, locked]);
check("simpan 2 dari 3, terkunci dilewati", ser.saved === 2 && ser.skippedLocked === 1);
const rawPayload = JSON.parse(ser.payloadJson);
check(
  "payload = clipboard P10-2 persis",
  rawPayload.format === m.CLIPBOARD_FORMAT && rawPayload.version === m.CLIPBOARD_VERSION,
);
check("anchor centroid", near(rawPayload.anchor.x, 5) && near(rawPayload.anchor.y, 10));
check("grup bersarang utuh di payload", rawPayload.items[1].group === `Rumah${SEP}Dapur${SEP}Meja`);
check("semua terkunci null", m.serializeTemplate([locked]).payloadJson === null);
check("kosong null", m.serializeTemplate([]).payloadJson === null);
a.materials[0].textureName = "berubah";
check("material deep-copy", JSON.parse(ser.payloadJson).items[0].materials[0].textureName === "y");

// --- parse payload tersimpan: roundtrip + rusak ditolak jujur
const payload = m.parseTemplatePayload(ser.payloadJson);
check("parse roundtrip", payload !== null && payload.items.length === 2);
check("parse bukan JSON ditolak", m.parseTemplatePayload("bukan json") === null);
check("parse format lain ditolak", m.parseTemplatePayload(JSON.stringify({ format: "template-v2", version: 1, anchor: { x: 0, y: 0, z: 0 }, items: [{}] })) === null);
check("parse versi lain ditolak", m.parseTemplatePayload(JSON.stringify({ ...rawPayload, version: 2 })) === null);
check("parse items kosong ditolak", m.parseTemplatePayload(JSON.stringify({ ...rawPayload, items: [] })) === null);
const badItem = JSON.parse(ser.payloadJson);
badItem.items[0].x = "bukan angka";
check("parse item rusak ditolak", m.parseTemplatePayload(JSON.stringify(badItem)) === null);
const badMaterial = JSON.parse(ser.payloadJson);
badMaterial.items[0].materials = [{ slot: 99, kind: "texture", modelId: 0, txdName: "x", textureName: "y", colorARGB: 0 }];
check("parse material invalid ditolak", m.parseTemplatePayload(JSON.stringify(badMaterial)) === null);

// --- sisipkan di kamera: relatif + grup + material utuh, nama unik, terbuka
let seq = 0;
const inserted = m.buildTemplateItems(payload, {
  mode: "at-camera",
  cameraTarget: { x: 100, y: 200, z: 30 },
  takenNames: ["A", "B"],
  newId: () => `tpl-${(seq += 1)}`,
});
check("sisip kamera A", near(inserted[0].x, 95) && near(inserted[0].y, 190) && near(inserted[0].z, 28));
check("sisip kamera relatif utuh", near(inserted[1].x - inserted[0].x, 10) && near(inserted[1].y - inserted[0].y, 20) && near(inserted[1].z - inserted[0].z, 4));
check("sisip nama unik", inserted[0].instanceName === "A 2" && inserted[1].instanceName === "B 2");
check("sisip id baru + tidak terkunci", inserted[0].instanceId === "tpl-1" && inserted.every((i) => !i.locked));
check("sisip grup bersarang utuh", inserted[1].group === `Rumah${SEP}Dapur${SEP}Meja`);
check("sisip visibility utuh", inserted[1].visible === false);
inserted[0].materials[0].textureName = "sisip";
check("sisip material tidak berbagi payload", payload.items[0].materials[0].textureName === "y");

// --- sisipkan di tempat: posisi tersimpan persis
const inPlace = m.buildTemplateItems(payload, {
  mode: "in-place",
  takenNames: [],
  newId: () => m.newInstanceId(),
});
check("sisip di tempat persis", inPlace[0].x === 0 && inPlace[1].x === 10 && inPlace[1].y === 20 && inPlace[1].z === 4);

// --- ringkasan jujur
const summary = m.templateSummary(payload);
check("ringkasan objek+grup+material", summary.includes("2 objek") && summary.includes("Rumah / Dapur") && summary.includes("2 slot material"), summary);

// --- satu undo membatalkan seluruh sisipan (command nyata)
const doc = new m.SceneDoc();
doc.items = [item({ instanceName: "Asli" })];
const history = new m.History(() => {});
const base = doc.items.length;
history.execute(
  new m.AddItemsCommand(
    doc,
    inserted.map((it, i) => ({ item: it, index: base + i })),
  ),
);
check("sisipan masuk scene", doc.items.length === 3);
history.undo();
check("satu undo menghapus seluruh sisipan", doc.items.length === 1 && doc.items[0].instanceName === "Asli");
history.redo();
check("redo mengembalikan sisipan", doc.items.length === 3);

console.log(`test-templates: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
