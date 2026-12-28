// B5 pie menu pure model tests (headless, esbuild bundle).
// Usage: node scripts/test-pie-menu.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-pie-menu-test-"));
const outfile = join(tmp, "pie-menu.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/studio/pie-menu.ts")],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile,
  logLevel: "silent",
});
const pm = await import(pathToFileURL(outfile).href);

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) passed += 1;
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const single = pm.buildPieMenu({ selectedCount: 1, anySelectedVisible: true });
check("single: 8 item radial", single.kind === "selection" && single.items.length === 8);
check("single: id persis subset konteks",
  JSON.stringify(single.items.map((i) => i.id)) ===
    JSON.stringify(["move", "rotate", "scale", "duplicate-grab", "hide", "lock", "focus", "delete"]));
check("single: judul Object", single.title === "Object");
check("digit 1-8 unik urut",
  single.items.every((i, idx) => i.digit === String(idx + 1)));
check("hotkey unik", new Set(single.items.map((i) => i.hotkey)).size === 8);
check("sudut slot unik", new Set(single.items.map((i) => i.angleDeg)).size === 8);
check("delete danger", single.items.find((i) => i.id === "delete")?.danger === true);
check("hide label saat terlihat",
  single.items.find((i) => i.id === "hide")?.label.startsWith("Hide"));

const many = pm.buildPieMenu({ selectedCount: 3, anySelectedVisible: false });
check("many: judul jumlah", many.title === "3 Objek");
check("many: semua tersembunyi label Show",
  many.items.find((i) => i.id === "hide")?.label.startsWith("Show"));

const empty = pm.buildPieMenu({ selectedCount: 0 });
check("empty: hanya aksi aman", empty.kind === "empty" &&
  JSON.stringify(empty.items.map((i) => i.id)) ===
    JSON.stringify(["add-asset", "select-all", "frame-all", "properties"]));
check("empty: tanpa mutasi",
  !empty.items.some((i) => ["delete", "lock", "move", "duplicate-grab"].includes(i.id)));

check("digit memilih", pm.pieItemForKey(single, "1")?.id === "move");
check("digit 8 delete", pm.pieItemForKey(single, "8")?.id === "delete");
check("huruf memilih", pm.pieItemForKey(single, "g")?.id === "move");
check("huruf kapital memilih", pm.pieItemForKey(single, "H")?.id === "hide");
check("kunci asing null", pm.pieItemForKey(single, "9") === null &&
  pm.pieItemForKey(single, "q") === null);
check("empty digit di luar rentang null", pm.pieItemForKey(empty, "5") === null);

check("blokir modal", pm.pieMenuBlocked({ modalTransform: true }) === "modal-transform");
check("blokir mengetik", pm.pieMenuBlocked({ typing: true }) === "typing");
check("blokir dialog", pm.pieMenuBlocked({ dialogOpen: true }) === "dialog");
check("blokir letak", pm.pieMenuBlocked({ placement: true }) === "placement");
check("blokir box", pm.pieMenuBlocked({ boxSelect: true }) === "box-select");
check("blokir circle", pm.pieMenuBlocked({ circleSelect: true }) === "circle-select");
check("blokir ukur", pm.pieMenuBlocked({ measure: true }) === "measure");
check("bebas saat bersih", pm.pieMenuBlocked({}) === null);

console.log(`test-pie-menu: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
