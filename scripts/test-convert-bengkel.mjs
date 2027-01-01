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
// Re-export conflict: --run membersihkan file generate lama dulu.
ok(src.includes("cleanGeneratedExportDir();"), "pembersihan export dipanggil sebelum harness");
// Hanya file generate dikenal: model (tanpa versi, *_v{n}, *_v{n}_part{n})
// + manifest/compatibility/pawn interior; file lain tidak disentuh.
for (const pat of ['".dff"', '".txd"', '".col"',
  '"_manifest.json"', '"_compatibility.md"', '"_interior.pwn"']) {
  ok(src.includes(pat), `pola generate ${pat} dibersihkan`);
}
ok(src.includes("*_v{n}"), "clean mencakup model cache-versioning *_v{n}");
ok(src.includes("isGeneratedExportFile(name)"), "clean memakai pola generate dikenal");
ok(src.includes('resolve(REPO_ROOT, "validation", "phase18", "export")'),
  "pembersihan hanya folder export persis");
ok(src.includes("isSymbolicLink()"), "symlink folder export ditolak");
ok(src.includes("assertNoForbiddenPathsOrExit(\"convert-bengkel-mlo\", { export: EXPORT_DIR })"),
  "folder export melewati guard produksi");
ok(src.includes("file hasil generate lama dihapus"), "jumlah file terhapus di-log");
ok(!src.includes("rmSync"), "tidak ada hapus rekursif");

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
