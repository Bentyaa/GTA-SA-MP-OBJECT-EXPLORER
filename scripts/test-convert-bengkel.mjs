// Phase 18 structural test: convert-bengkel-mlo jalur biner tidak
// lagi mewajibkan XML archetype; jalur XML tetap ada (--xml).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert";

let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

const src = readFileSync("scripts/convert-bengkel-mlo.mjs", "utf8");
ok(src.includes("XML TIDAK wajib") || src.includes("XML tidak diperlukan"),
  "jalur biner menyatakan XML tidak wajib");
ok(src.includes("phase18_bengkel_e2e_export"), "harness E2E dirujuk");
ok(src.includes("--xml"), "jalur XML lama tetap didukung");
ok(src.includes("(/bengkel)"), "instruksi teleport /bengkel");
ok(!src.includes("/p16"), "command lama /p16 sudah diganti");
ok(!src.includes("geometri di\ndalamnya belum ter-decode"),
  "pesan BLOCKED lama (biner belum ter-decode) sudah dihapus");

const structural = spawnSync(process.execPath,
  ["scripts/convert-bengkel-mlo.mjs", "--structural-only"], { encoding: "utf8" });
ok(structural.status === 0, "structural-only exit 0");
ok(structural.stdout.includes("jalur BINER"), "structural menyebut jalur biner");
ok(structural.stdout.includes("XML TIDAK wajib"), "structural: XML tidak wajib");

// Folder biner nyata bengkel (tanpa XML sama sekali) tidak BLOCKED.
const binary = spawnSync(process.execPath, [
  "scripts/convert-bengkel-mlo.mjs",
  "--source", "validation/phase17/bengkel_free2/source/bengkel_free2/stream",
], { encoding: "utf8" });
ok(binary.status === 0, `folder biner tanpa XML exit 0 (dapat ${binary.status})`);
ok(binary.stdout.includes("Jalur BINER Phase 18"), "jalur biner dipilih");
ok(!binary.stdout.includes("BLOCKED"), "tidak BLOCKED tanpa XML");

console.log(`test-convert-bengkel: ${n} checks LULUS`);
