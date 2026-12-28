// Phase 9 P9-6 regression tests: bookmark naming/validation,
// jump-to-coordinate parsing, grid-follow centre snapping, and the
// autosave/recovery decision rules. Headless (esbuild bundle, same
// pattern as test-placement). Real WebView2 camera/grid behaviour and
// SQLite bookmark/draft persistence are validated on Windows by
// scripts/validate-environment.mjs and cargo tests — not claimed here.
//
// Usage: node scripts/test-environment.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-environment-test-"));

function bundle(entry, name) {
  const outfile = join(tmp, name);
  buildSync({
    entryPoints: [resolve(__dirname, entry)],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    outfile,
    logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

const env = await bundle("../src/studio/environment.ts", "environment.mjs");

let passed = 0;
let failed = 0;
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
  } else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ------------------------------------------------------------ bookmarks
{
  check("unique name free", env.uniqueBookmarkName(["Dermaga"], "Bukit") === "Bukit");
  check("unique name clash numbered",
    env.uniqueBookmarkName(["Dermaga"], "Dermaga") === "Dermaga 2");
  check("unique name case-insensitive",
    env.uniqueBookmarkName(["dermaga", "Dermaga 2"], "DERMAGA") === "DERMAGA 3");
  check("unique name trims", env.uniqueBookmarkName([], "  Area  ") === "Area");
  check("unique name empty falls back", env.uniqueBookmarkName([], "  ") === "Area");
  check("default name sequence",
    env.defaultBookmarkName([]) === "Area 1" &&
    env.defaultBookmarkName(["Area 1"]) === "Area 2" &&
    env.defaultBookmarkName(["Area 2"]) === "Area 1");

  const good = { name: "Dermaga", camera: [1500.5, -2600.25, 40], target: [1500, -2593, 13.5] };
  check("valid bookmark", env.validateBookmark(good) === null);
  check("empty name rejected", env.validateBookmark({ ...good, name: "  " }) !== null);
  check("long name rejected",
    env.validateBookmark({ ...good, name: "a".repeat(81) }) !== null);
  check("NaN camera rejected",
    env.validateBookmark({ ...good, camera: [Number.NaN, 0, 0] }) !== null);
  check("out-of-limit target rejected",
    env.validateBookmark({ ...good, target: [20001, 0, 0] }) !== null);
  check("limit boundary accepted",
    env.validateBookmark({ ...good, target: [20000, -20000, 0] }) === null);
}

// -------------------------------------------------------- jump parsing
{
  check("parse spaces", eq(env.parseJumpCoordinate("1500 -2593 13.5"), [1500, -2593, 13.5]));
  check("parse commas", eq(env.parseJumpCoordinate("1500, -2593, 13.5"), [1500, -2593, 13.5]));
  check("parse tight commas", eq(env.parseJumpCoordinate("1,2,3"), [1, 2, 3]));
  check("parse negatives/decimals",
    eq(env.parseJumpCoordinate("-0.5 0.25 -3"), [-0.5, 0.25, -3]));
  check("parse too few rejected", env.parseJumpCoordinate("1 2") === null);
  check("parse too many rejected", env.parseJumpCoordinate("1 2 3 4") === null);
  check("parse text rejected", env.parseJumpCoordinate("ke dermaga") === null);
  check("parse NaN rejected", env.parseJumpCoordinate("NaN 0 0") === null);
  check("parse Infinity rejected", env.parseJumpCoordinate("Infinity 0 0") === null);
  check("parse over limit rejected", env.parseJumpCoordinate("20001 0 0") === null);
  check("parse empty rejected", env.parseJumpCoordinate("") === null);

  check("fields ok", eq(env.jumpCoordinateFromFields("10", "-20", "3.5"), [10, -20, 3.5]));
  check("fields empty rejected", env.jumpCoordinateFromFields("10", "", "3") === null);
  check("fields text rejected", env.jumpCoordinateFromFields("x", "0", "0") === null);
  check("fields over limit rejected",
    env.jumpCoordinateFromFields("0", "0", "-20001") === null);
}

// ---------------------------------------------------------- grid follow
{
  check("grid centre snaps to step",
    eq(env.gridFollowCenter([1500.4, -2593.6, 13.5], 1), [1500, -2594]));
  check("grid centre step 5",
    eq(env.gridFollowCenter([1502, -2593, 0], 5), [1500, -2595]));
  check("grid centre step 0.5",
    eq(env.gridFollowCenter([1.3, -1.3, 0], 0.5), [1.5, -1.5]));
  check("grid centre exact multiple stays",
    eq(env.gridFollowCenter([2000, -2000, 0], 10), [2000, -2000]));
  check("grid centre invalid step unsnapped",
    eq(env.gridFollowCenter([1.23456789, 2, 0], 0), [1.234568, 2]));
  check("grid centre NaN target safe",
    eq(env.gridFollowCenter([Number.NaN, 5, 0], 1), [0, 0]));
  check("grid centre no negative zero",
    Object.is(env.gridFollowCenter([-0.1, -0.1, 0], 1)[0], 0));
  // Lines stay on world multiples: centre is always a step multiple.
  for (const [target, step] of [[[123.4, -987.6, 0], 2], [[-45.5, 45.5, 0], 5]]) {
    const [cx, cy] = env.gridFollowCenter(target, step);
    check(`grid centre multiple of ${step}`,
      cx % step === 0 && cy % step === 0, `${cx},${cy}`);
  }
}

// ------------------------------------------------------ recovery decision
{
  const draft = {
    draftKey: "scene:7",
    sceneId: 7,
    sceneName: "Dermaga",
    baseUpdatedAt: "2026-12-28 04:00:00.000",
    objectCount: 3,
    updatedAt: "2026-12-28 04:05:00.000",
  };
  check("newer draft recoverable",
    env.draftIsRecoverable(draft, "2026-12-28 04:00:00.000") === true);
  check("manual save after draft makes it stale",
    env.draftIsRecoverable(draft, "2026-12-28 04:06:00.000") === false);
  check("manual save at draft time makes it stale",
    env.draftIsRecoverable(draft, "2026-12-28 04:05:00.000") === false);
  check("draft not newer than base rejected",
    env.draftIsRecoverable(
      { ...draft, updatedAt: "2026-12-28 04:00:00.000" },
      "2026-12-28 03:00:00.000",
    ) === false);
  check("unsaved draft recoverable",
    env.draftIsRecoverable(
      { ...draft, draftKey: "unsaved", sceneId: null, baseUpdatedAt: "" },
      null,
    ) === true);
  check("missing draft timestamp rejected",
    env.draftIsRecoverable({ ...draft, updatedAt: "" }, null) === false);
  check("draft key scene", env.draftKeyForScene(7) === "scene:7");
  check("draft key unsaved", env.draftKeyForScene(null) === "unsaved");
}

// ------------------------------------------------------------ autosave
{
  const base = { enabled: true, dirty: true, firstDirtyAt: 0, lastChangeAt: 0 };
  check("autosave not due immediately",
    env.autosaveDue({ ...base, now: 1000 }) === false);
  check("autosave due after debounce",
    env.autosaveDue({ ...base, now: env.AUTOSAVE_DEBOUNCE_MS }) === true);
  check("autosave debounce resets on edit",
    env.autosaveDue({ ...base, now: 10000, lastChangeAt: 9000 }) === false);
  check("autosave max wait during continuous editing",
    env.autosaveDue({
      ...base,
      now: env.AUTOSAVE_MAX_WAIT_MS,
      lastChangeAt: env.AUTOSAVE_MAX_WAIT_MS - 1000,
    }) === true);
  check("autosave disabled never due",
    env.autosaveDue({ ...base, enabled: false, now: 999999 }) === false);
  check("autosave clean never due",
    env.autosaveDue({ ...base, dirty: false, now: 999999 }) === false);
  check("autosave no dirty stamp never due",
    env.autosaveDue({ ...base, now: 999999, firstDirtyAt: null }) === false);
  check("autosave delay debounce",
    env.autosaveDelayMs({ now: 0, firstDirtyAt: 0, lastChangeAt: 0 }) ===
      env.AUTOSAVE_DEBOUNCE_MS);
  check("autosave delay max-wait wins",
    env.autosaveDelayMs({
      now: env.AUTOSAVE_MAX_WAIT_MS - 1000,
      firstDirtyAt: 0,
      lastChangeAt: env.AUTOSAVE_MAX_WAIT_MS - 1000,
    }) === 1000);
  check("autosave delay never negative",
    env.autosaveDelayMs({ now: 999999, firstDirtyAt: 0, lastChangeAt: 0 }) === 0);
}

// ------------------------------------------- P10-1 recovery session gate
{
  const draft = {
    draftKey: "scene:7", sceneId: 7, sceneName: "Uji",
    baseUpdatedAt: "2026-12-28 04:00:00.000", objectCount: 2,
    updatedAt: "2026-12-28 04:05:00.000",
  };
  const gate = new env.RecoveryPromptGate();
  check("gate prompts first time", gate.shouldPrompt(draft) === true);
  gate.markPrompted(draft);
  check("gate blocks second modal same draft",
    gate.shouldPrompt(draft) === false);
  check("gate blocks same version copy",
    gate.shouldPrompt({ ...draft }) === false);
  const newer = { ...draft, updatedAt: "2026-12-28 04:09:00.000" };
  check("gate allows newer draft version", gate.shouldPrompt(newer) === true);
  const other = { ...draft, draftKey: "unsaved", sceneId: null };
  check("gate allows different draft", gate.shouldPrompt(other) === true);
  check("gate key format",
    env.recoveryPromptKey(draft) === "scene:7@2026-12-28 04:05:00.000");
  check("gate prompted keys listed",
    eq(gate.promptedKeys(), ["scene:7@2026-12-28 04:05:00.000"]));
  const fresh = new env.RecoveryPromptGate();
  check("fresh session prompts again", fresh.shouldPrompt(draft) === true);

  const stale = { ...draft, draftKey: "scene:8", sceneId: 8 };
  const unsaved = {
    draftKey: "unsaved", sceneId: null, sceneName: "",
    baseUpdatedAt: "", objectCount: 1,
    updatedAt: "2026-12-28 04:06:00.000",
  };
  const byId = new Map([[7, "2026-12-28 04:00:00.000"],
    [8, "2026-12-28 04:10:00.000"]]);
  const selected = env.selectRecoverableDrafts([draft, stale, unsaved], byId);
  check("select keeps recoverable + unsaved, drops stale",
    eq(selected.map((d) => d.draftKey), ["scene:7", "unsaved"]));
  check("select empty list", eq(env.selectRecoverableDrafts([], byId), []));
  check("select missing scene judged on base only",
    env.selectRecoverableDrafts([draft], new Map()).length === 1);
}

console.log(`test-environment: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
