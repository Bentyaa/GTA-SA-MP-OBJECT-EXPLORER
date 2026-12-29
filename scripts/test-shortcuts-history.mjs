// Phase 10 P10-7 Stage 4 regression tests: the single shortcut registry
// (handler + help panel share it) and history timeline/jumpTo.
// Headless (esbuild bundle, same pattern as test-export-preset).
// The studio.ts wiring (actions, panel rendering) is validated on Windows.
//
// Usage: node scripts/test-shortcuts-history.mjs

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-shortcuts-history-test-"));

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

const sc = await bundle("../src/studio/shortcuts.ts", "shortcuts.mjs");
const hi = await bundle("../src/studio/history.ts", "history.mjs");
const { SHORTCUTS, matchShortcut, matchesShortcut, shortcutGroups } = sc;
const { History } = hi;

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
const ev = (key, mods = {}) => ({
  key,
  code: mods.code ?? "",
  ctrlKey: Boolean(mods.ctrl),
  metaKey: Boolean(mods.meta),
  shiftKey: Boolean(mods.shift),
  altKey: Boolean(mods.alt),
});

// --- registry shape: unique ids, complete entries, expected coverage
const EXPECTED_IDS = [
  "save", "escape-placement", "placement-rotate",
  "undo", "redo", "redo-alt",
  "duplicate", "copy", "paste-in-place", "paste-at-camera",
  "group", "ungroup", "delete", "delete-backspace",
  "duplicate-grab", "delete-x", "move-collection", "add-menu",
  "rename-f2", "join-group", "separate-group",
  "pie-menu", "pie-menu-tilde",
  "select-all", "escape-box-select", "escape-measure",
  "escape-circle-select", "escape-clear-selection",
  "toggle-visibility", "select-all-blender", "deselect-all",
  "box-select-mode", "circle-select-mode",
  "unhide-all", "hide-unselected", "toggle-lock",
  "nudge",
  "escape-modal", "modal-axis", "modal-numeric", "modal-confirm", "modal-snap",
  "modal-grab", "modal-rotate", "modal-scale",
  "gizmo-translate", "gizmo-rotate", "gizmo-scale",
  "frame-selection", "view-front", "view-right", "view-top",
  "view-ortho-toggle", "view-focus-selected", "view-frame-all",
  "help",
];
check("registry ids exact and in priority order",
  eq(SHORTCUTS.map((s) => s.id), EXPECTED_IDS),
  SHORTCUTS.map((s) => s.id).join(","));
check("registry ids unique",
  new Set(SHORTCUTS.map((s) => s.id)).size === SHORTCUTS.length);
for (const def of SHORTCUTS) {
  check(`entry ${def.id} complete`,
    Boolean(def.keys && def.label && def.group && def.match &&
      def.match.key && "mod" in def.match && "shift" in def.match && "alt" in def.match));
}

// --- every entry matches its own synthetic event in its own context
function syntheticEvent(def) {
  const key = Array.isArray(def.match.key) ? def.match.key[0] : def.match.key;
  return ev(key, {
    code: def.code ?? "",
    ctrl: def.match.mod === true,
    shift: def.match.shift === true,
    alt: def.match.alt === true,
  });
}
function ownContext(def) {
  if (def.context === "placement") return { placement: true };
  if (def.context === "box-select") return { boxSelect: true };
  if (def.context === "circle-select") return { circleSelect: true };
  if (def.context === "measure") return { measure: true };
  if (def.context === "modal-ready") return { modalReady: true };
  if (def.context === "modal") return { modalTransform: true };
  return {};
}
for (const def of SHORTCUTS) {
  check(`synthetic event matches ${def.id}`,
    matchShortcut(syntheticEvent(def), ownContext(def)) === def.id,
    `got ${matchShortcut(syntheticEvent(def), ownContext(def))}`);
}
// Meta counts as mod, exactly like the old handler.
check("Cmd+S saves", matchShortcut(ev("s", { meta: true })) === "save");
check("Cmd+Shift+Z redoes", matchShortcut(ev("z", { meta: true, shift: true })) === "redo-alt");
// Key case is normalized. B3: Shift+H is hide-unselected, plain h
// toggles the selection, Alt+H unhides all — three distinct ids.
check("plain h toggles visibility", matchShortcut(ev("h")) === "toggle-visibility");
check("Shift+H hides unselected", matchShortcut(ev("H", { shift: true })) === "hide-unselected");
check("Alt+H unhides all", matchShortcut(ev("h", { alt: true })) === "unhide-all");
check("capital W is gizmo translate", matchShortcut(ev("W", { shift: true })) === "gizmo-translate");

// --- help panel groups are the registry, nothing added or lost
const groups = shortcutGroups();
const flat = groups.flatMap((g) => g.shortcuts);
check("panel groups flatten to registry (count)", flat.length === SHORTCUTS.length);
check("panel groups flatten to registry (ids, order)",
  eq(flat.map((s) => s.id), SHORTCUTS.map((s) => s.id)));
check("panel group headings in order",
  eq(groups.map((g) => g.group),
    ["Scene", "Mode letak", "Riwayat", "Edit", "Seleksi", "Transformasi", "Tampilan", "Bantuan"]),
  groups.map((g) => g.group).join(","));
for (const g of groups) {
  check(`group ${g.group} non-empty and homogeneous`,
    g.shortcuts.length > 0 && g.shortcuts.every((s) => s.group === g.group));
}
check("shortcutGroups returns fresh arrays",
  shortcutGroups() !== groups && shortcutGroups()[0].shortcuts !== groups[0].shortcuts);

// --- guards: modal blocks everything, typing lets only Ctrl+S through
for (const def of SHORTCUTS) {
  check(`modal blocks ${def.id}`,
    matchShortcut(syntheticEvent(def), { ...ownContext(def), modalOpen: true }) === null);
  const typingResult = matchShortcut(syntheticEvent(def), { ...ownContext(def), typing: true });
  check(`typing guard ${def.id}`,
    def.id === "save" ? typingResult === "save" : typingResult === null,
    `got ${typingResult}`);
}
check("modal+typing still blocks Ctrl+S",
  matchShortcut(ev("s", { ctrl: true }), { modalOpen: true, typing: true }) === null);

// --- context priority: placement Esc/R and box Esc win their shadows
check("R in placement rotates ghost",
  matchShortcut(ev("r"), { placement: true }) === "placement-rotate");
check("Shift+R in placement rotates ghost (reverse)",
  matchShortcut(ev("R", { shift: true }), { placement: true }) === "placement-rotate");
check("R outside placement is gizmo scale",
  matchShortcut(ev("r")) === "gizmo-scale");
check("Ctrl+R in placement falls through to gizmo scale (old handler)",
  matchShortcut(ev("r", { ctrl: true }), { placement: true }) === "gizmo-scale");
check("Esc in placement cancels placement",
  matchShortcut(ev("Escape"), { placement: true }) === "escape-placement");
check("Esc in placement+box cancels placement first (old order)",
  matchShortcut(ev("Escape"), { placement: true, boxSelect: true }) === "escape-placement");
check("Esc in box select exits box mode",
  matchShortcut(ev("Escape"), { boxSelect: true }) === "escape-box-select");
check("Esc in measure exits measure mode (P10-12)",
  matchShortcut(ev("Escape"), { measure: true }) === "escape-measure");
check("Esc plain clears selection",
  matchShortcut(ev("Escape")) === "escape-clear-selection");

// --- exact Shift where it distinguishes commands
check("Ctrl+V paste in place", matchShortcut(ev("v", { ctrl: true })) === "paste-in-place");
check("Ctrl+Shift+V paste at camera, not in place",
  matchShortcut(ev("V", { ctrl: true, shift: true })) === "paste-at-camera");
check("Shift+V alone is nothing", matchShortcut(ev("V", { shift: true })) === null);
check("Ctrl+Alt+Shift+V is nothing (new entry is exact on Alt)",
  matchShortcut(ev("V", { ctrl: true, shift: true, alt: true })) === null);
check("Ctrl+C copy", matchShortcut(ev("c", { ctrl: true })) === "copy");
check("Ctrl+Shift+C is nothing (old handler)", matchShortcut(ev("C", { ctrl: true, shift: true })) === null);
check("Ctrl+Z undo", matchShortcut(ev("z", { ctrl: true })) === "undo");
check("Ctrl+Y redo", matchShortcut(ev("y", { ctrl: true })) === "redo");
check("Ctrl+G group", matchShortcut(ev("g", { ctrl: true })) === "group");
check("Ctrl+Shift+G ungroup", matchShortcut(ev("G", { ctrl: true, shift: true })) === "ungroup");
check("Ctrl+D duplicate", matchShortcut(ev("d", { ctrl: true })) === "duplicate");
check("Ctrl+A select all", matchShortcut(ev("a", { ctrl: true })) === "select-all");
check("Delete deletes", matchShortcut(ev("Delete")) === "delete");
check("Backspace deletes", matchShortcut(ev("Backspace")) === "delete-backspace");
// --- B4 object workflow entries
check("Shift+D duplicate+grab", matchShortcut(ev("D", { shift: true })) === "duplicate-grab");
check("plain D is nothing", matchShortcut(ev("d")) === null);
check("X deletes with confirm", matchShortcut(ev("x")) === "delete-x");
check("Shift+X outside modal deletes", matchShortcut(ev("X", { shift: true })) === "delete-x");
check("X in modal is axis, not delete",
  matchShortcut(ev("x"), { modalTransform: true }) === "modal-axis");
check("M move to collection", matchShortcut(ev("m")) === "move-collection");
check("Shift+A add menu, not select all",
  matchShortcut(ev("A", { shift: true })) === "add-menu");
check("F2 rename", matchShortcut(ev("F2")) === "rename-f2");
check("Ctrl+J join group", matchShortcut(ev("j", { ctrl: true })) === "join-group");
check("P separate", matchShortcut(ev("p")) === "separate-group");
check("Ctrl+M/P/X not hijacked",
  matchShortcut(ev("m", { ctrl: true })) === null &&
  matchShortcut(ev("p", { ctrl: true })) === null);

// --- new P10-7 entries H / L / ?
check("H toggles visibility", matchShortcut(ev("h")) === "toggle-visibility");
check("L toggles lock", matchShortcut(ev("l")) === "toggle-lock");
check("Shift+L toggles lock", matchShortcut(ev("L", { shift: true })) === "toggle-lock");
check("? opens help (Shift+/ layout)", matchShortcut(ev("?", { shift: true })) === "help");
check("? opens help (unshifted layout)", matchShortcut(ev("?")) === "help");
check("/ alone is nothing", matchShortcut(ev("/")) === null);
check("Ctrl+H/L/? are not hijacked",
  matchShortcut(ev("h", { ctrl: true })) === null &&
  matchShortcut(ev("l", { ctrl: true })) === null &&
  matchShortcut(ev("?", { ctrl: true, shift: true })) === null);
check("Alt+L is nothing (Alt+H kini unhide B3)",
  matchShortcut(ev("l", { alt: true })) === null);

// --- nudge: six keys, Shift coarse / Alt fine, Ctrl stays with the OS
for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown"]) {
  check(`nudge ${key}`, matchShortcut(ev(key)) === "nudge");
  check(`nudge ${key} Shift`, matchShortcut(ev(key, { shift: true })) === "nudge");
  check(`nudge ${key} Alt`, matchShortcut(ev(key, { alt: true })) === "nudge");
  check(`nudge ${key} Shift+Alt`, matchShortcut(ev(key, { shift: true, alt: true })) === "nudge");
  check(`Ctrl+${key} is not nudge`, matchShortcut(ev(key, { ctrl: true })) === null);
}

// --- old modifier tolerance preserved exactly (documented quirks)
check("Ctrl+Shift+S still saves (old)", matchShortcut(ev("S", { ctrl: true, shift: true })) === "save");
check("Ctrl+Alt+Z still undoes (old)", matchShortcut(ev("z", { ctrl: true, alt: true })) === "undo");
check("Ctrl+Shift+D still duplicates (old)", matchShortcut(ev("D", { ctrl: true, shift: true })) === "duplicate");
check("Ctrl+Delete still deletes (old)", matchShortcut(ev("Delete", { ctrl: true })) === "delete");
check("Ctrl+W still gizmo translate (old)", matchShortcut(ev("w", { ctrl: true })) === "gizmo-translate");
check("Ctrl+E still gizmo rotate (old)", matchShortcut(ev("e", { ctrl: true })) === "gizmo-rotate");
check("Ctrl+F still frames selection (old)", matchShortcut(ev("f", { ctrl: true })) === "frame-selection");
check("plain S/Z/V/G/D are nothing (A/C kini B3)",
  ["s", "z", "v", "g", "d"].every((k) => matchShortcut(ev(k)) === null));
check("unknown keys are nothing",
  matchShortcut(ev("x", { ctrl: true })) === null &&
  matchShortcut(ev("F1")) === null &&
  matchShortcut(ev("Enter")) === null);

// --- no combination is claimed twice in one context, except the explicit
// context entries shadowing a general one (placement Esc/R, box Esc).
const allKeys = [...new Set(SHORTCUTS.flatMap((d) =>
  Array.isArray(d.match.key) ? d.match.key : [d.match.key]))];
const contexts = [
  ["plain", {}],
  ["placement", { placement: true }],
  ["box", { boxSelect: true }],
  ["placement+box", { placement: true, boxSelect: true }],
  ["modal-ready", { modalReady: true }],
  ["modal", { modalTransform: true }],
  ["placement+modal-ready", { placement: true, modalReady: true }],
];
for (const [ctxName, ctx] of contexts) {
  let unexpected = [];
  let shadowed = 0;
  for (const key of allKeys) {
    for (let bits = 0; bits < 8; bits += 1) {
      const event = ev(key, { ctrl: bits & 1, shift: bits & 2, alt: bits & 4 });
      const active = SHORTCUTS.filter((d) =>
        (!d.context ||
          (d.context === "placement" && ctx.placement) ||
          (d.context === "box-select" && ctx.boxSelect) ||
          (d.context === "measure" && ctx.measure) ||
          (d.context === "modal-ready" && ctx.modalReady) ||
          (d.context === "modal" && ctx.modalTransform)) &&
        matchesShortcut(d, event));
      if (active.length > 1) {
        // Allowed only when a context entry shadows general entries and
        // matchShortcut resolves to the first (highest-priority) one.
        const hasContextEntry = active.some((d) => d.context);
        const resolved = active.find((d) => d.id === matchShortcut(event, ctx));
        if (hasContextEntry && resolved && (resolved === active[0] || resolved.context)) {
          shadowed += 1;
        } else {
          unexpected.push(`${key}/${bits}:${active.map((d) => d.id).join("+")}`);
        }
      } else if (active.length === 1) {
        if (matchShortcut(event, ctx) !== active[0].id) {
          unexpected.push(`${key}/${bits}:resolved ${matchShortcut(event, ctx)} != ${active[0].id}`);
        }
      } else if (matchShortcut(event, ctx) !== null) {
        unexpected.push(`${key}/${bits}:resolved ${matchShortcut(event, ctx)} but no entry matches`);
      }
    }
  }
  check(`no combination conflicts in ${ctxName} context`,
    unexpected.length === 0, unexpected.slice(0, 5).join("; "));
  // Exact shadow counts: Esc has 8 modifier combos, placement R has 4
  // (mod off, Shift/Alt any). Anything else means a new overlap appeared.
  // B2: modal-ready R (mod off, Alt off, Shift any = 2 combos) shadows
  // gizmo-scale; modal Esc (8) + Backspace numeric (2) shadow the
  // general Esc/Backspace entries. B4: modal X axis (Shift any = 2)
  // shadows delete-x, so modal shadows = 12.
  const expectedShadowed =
    ctxName === "plain" ? 0 :
    ctxName === "placement" ? 12 :
    ctxName === "box" ? 8 :
    ctxName === "modal-ready" ? 2 :
    ctxName === "modal" ? 12 :
    ctxName === "placement+modal-ready" ? 12 : 12;
  check(`only explicit context shadows in ${ctxName} (${expectedShadowed})`,
    shadowed === expectedShadowed, `got ${shadowed}`);
}

// =====================================================================
// History timeline + jumpTo
// =====================================================================
function makeHistory() {
  const log = [];
  const heard = [];
  const history = new History((cmd) => heard.push(cmd));
  const cmd = (label, extra = {}) => ({
    label,
    execute() { log.push(`do:${label}`); },
    undo() { log.push(`undo:${label}`); },
    ...extra,
  });
  return { history, log, heard, cmd };
}

{
  const { history, log, heard, cmd } = makeHistory();
  check("empty timeline", eq(history.timeline(), { labels: [], current: 0 }));
  check("jumpTo on empty is no-op", history.jumpTo(0) === false && heard.length === 0);
  check("jumpTo clamp on empty is no-op", history.jumpTo(5) === false && heard.length === 0);

  history.execute(cmd("A"));
  history.execute(cmd("B"));
  history.execute(cmd("C"));
  check("timeline after 3 executes",
    eq(history.timeline(), { labels: ["A", "B", "C"], current: 3 }));
  check("timeline labels is a fresh array",
    history.timeline().labels !== history.timeline().labels);

  history.undo();
  check("timeline after undo keeps redo label",
    eq(history.timeline(), { labels: ["A", "B", "C"], current: 2 }));
  history.redo();
  check("timeline after redo", eq(history.timeline(), { labels: ["A", "B", "C"], current: 3 }));
  history.undo();
  history.undo();
  check("timeline after 2 undos", eq(history.timeline(), { labels: ["A", "B", "C"], current: 1 }));
  check("depth agrees with timeline",
    eq(history.depth(), { undo: 1, redo: 2 }));

  // jump forward: one listener call, synthetic full-sync command
  log.length = 0;
  const heardBefore = heard.length;
  check("jumpTo forward moves", history.jumpTo(3) === true);
  check("jumpTo forward redoes in chronological order", eq(log, ["do:B", "do:C"]), log.join(","));
  check("jumpTo forward listener exactly once", heard.length === heardBefore + 1);
  const synth = heard[heard.length - 1];
  check("jumpTo synthetic affectedIds undefined (full sync)", synth.affectedIds === undefined);
  check("jumpTo synthetic affectsVisuals not false", synth.affectsVisuals !== false);
  check("jumpTo synthetic label honest",
    synth.label === "Redo 2 langkah (riwayat 3/3)", synth.label);
  check("timeline after jump forward", eq(history.timeline(), { labels: ["A", "B", "C"], current: 3 }));

  // jump backward
  log.length = 0;
  check("jumpTo backward moves", history.jumpTo(0) === true);
  check("jumpTo backward undoes newest first", eq(log, ["undo:C", "undo:B", "undo:A"]), log.join(","));
  check("jumpTo backward label honest",
    heard[heard.length - 1].label === "Undo 3 langkah (riwayat 0/3)",
    heard[heard.length - 1].label);
  check("canUndo/canRedo after jump to 0", !history.canUndo() && history.canRedo());
  check("redoLabel after jump to 0 is oldest", history.redoLabel() === "A");

  // no-op and clamping
  const heardAt0 = heard.length;
  check("jumpTo current position is no-op",
    history.jumpTo(0) === false && heard.length === heardAt0);
  check("jumpTo NaN is no-op", history.jumpTo(Number.NaN) === false && heard.length === heardAt0);
  check("jumpTo beyond end clamps", history.jumpTo(99) === true &&
    eq(history.timeline(), { labels: ["A", "B", "C"], current: 3 }));
  check("jumpTo negative clamps", history.jumpTo(-5) === true &&
    eq(history.timeline(), { labels: ["A", "B", "C"], current: 0 }));
  check("jumpTo Infinity clamps to end", history.jumpTo(Number.POSITIVE_INFINITY) === true &&
    history.timeline().current === 3);
  check("jumpTo fractional truncates", history.jumpTo(1.9) === true &&
    history.timeline().current === 1);

  // new execute after undo still clears the redo future from the timeline
  history.execute(cmd("D"));
  check("execute after jump-back drops redo labels",
    eq(history.timeline(), { labels: ["A", "D"], current: 2 }));
  check("undo/redo still work after jumps",
    history.undo() === "D" && history.redo() === "D" &&
    eq(history.timeline(), { labels: ["A", "D"], current: 2 }));

  history.clear();
  check("clear empties timeline", eq(history.timeline(), { labels: [], current: 0 }));
}

{
  // mergeKey folding stays one timeline entry; pushApplied is listed too
  const { history, log, cmd } = makeHistory();
  let value = 0;
  const mergeable = (to) => ({
    label: "Geser objek",
    mergeKey: "nudge:obj1",
    execute() { value = to; },
    undo() { value = 0; },
    absorb(next) { value = next.to; this.execute = () => { value = next.to; }; return true; },
    to,
  });
  history.execute(mergeable(1));
  history.execute(mergeable(2));
  history.execute(mergeable(3));
  check("mergeKey folds to one timeline entry",
    eq(history.timeline(), { labels: ["Geser objek"], current: 1 }));
  history.undo();
  check("merged entry undoes to origin", value === 0);
  history.redo();
  check("merged entry redoes to latest", value === 3);

  history.pushApplied(cmd("Drag gizmo"));
  check("pushApplied appears in timeline",
    eq(history.timeline(), { labels: ["Geser objek", "Drag gizmo"], current: 2 }));
  check("jumpTo across merged+applied entries",
    history.jumpTo(0) === true && value === 0 && eq(log, ["undo:Drag gizmo"]));
  check("jump back across merged+applied entries",
    history.jumpTo(2) === true && value === 3);
}

// --- B3 Blender selection/view: no same-context double claim
check("A selects all", matchShortcut(ev("a")) === "select-all-blender");
check("Alt+A deselects", matchShortcut(ev("a", { alt: true })) === "deselect-all");
check("Ctrl+A still select-all lama", matchShortcut(ev("a", { ctrl: true })) === "select-all");
check("Shift+A add menu (B4)", matchShortcut(ev("A", { shift: true })) === "add-menu");
check("B box mode", matchShortcut(ev("b")) === "box-select-mode");
check("C circle mode", matchShortcut(ev("c")) === "circle-select-mode");
check("Ctrl+C copy untouched by C", matchShortcut(ev("c", { ctrl: true })) === "copy");
check("Esc in circle exits circle", matchShortcut(ev("Escape"), { circleSelect: true }) === "escape-circle-select");
check("Numpad1 front", matchShortcut(ev("1", { code: "Numpad1" })) === "view-front");
check("top-row 1 does not trigger front", matchShortcut(ev("1", { code: "Digit1" })) === null);
check("Numpad3 right", matchShortcut(ev("3", { code: "Numpad3" })) === "view-right");
check("Numpad7 top", matchShortcut(ev("7", { code: "Numpad7" })) === "view-top");
check("Numpad5 ortho", matchShortcut(ev("5", { code: "Numpad5" })) === "view-ortho-toggle");
check("Numpad. focus", matchShortcut(ev(".", { code: "NumpadDecimal" })) === "view-focus-selected");
check("plain dot does not focus", matchShortcut(ev(".", { code: "Period" })) === null);
check("Home frame all", matchShortcut(ev("Home")) === "view-frame-all");
check("typing guard A", matchShortcut(ev("a"), { typing: true }) === null);
check("typing guard numpad", matchShortcut(ev("1", { code: "Numpad1" }), { typing: true }) === null);

console.log(`test-shortcuts-history: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
