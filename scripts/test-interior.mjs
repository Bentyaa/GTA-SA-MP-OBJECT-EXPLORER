// Phase 15 interior state/hierarchy tests (pure logic).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "gtoe-interior-test-"));
const outfile = join(tmp, "interior.mjs");
buildSync({
  entryPoints: [resolve(__dirname, "../src/lib/interior.ts")],
  bundle: true, format: "esm", platform: "browser",
  target: "es2022", outfile, logLevel: "silent",
});
const m = await import(pathToFileURL(outfile).href);

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed += 1; console.log(`ok ${name}`); }
  else { failed += 1; console.log(`FAIL ${name} ${detail}`); }
}

const report = {
  archetype: {
    name: "test_interior", texture_dictionary: "txd",
    drawable_dictionary: "dd", physics_dictionary: "phys",
    bb_min: [-10, -10, 0], bb_max: [10, 10, 6],
    rooms: [
      { index: 0, name: "limbo", bb_min: [-10, -10, 0], bb_max: [10, 10, 6],
        timecycle_name: null, portal_count: 1, floor_id: 0, attached_objects: [0] },
      { index: 1, name: "living", bb_min: [-5, -5, 0], bb_max: [5, 5, 3],
        timecycle_name: "INT", portal_count: 1, floor_id: 0, attached_objects: [2] },
    ],
    portals: [{ index: 0, room_from: 0, room_to: 1,
      corners: [[2, -0.5, 0], [2, 0.5, 0], [2, 0.5, 2.2], [2, -0.5, 2.2]],
      attached_objects: [1] }],
    entities: [
      { index: 0, entity_type: "CEntityDef", archetype_name: "shell",
        position: [0, 0, 0], room_index: 0, portal_index: null, door: null },
      { index: 1, entity_type: "CEntityDef", archetype_name: "door",
        position: [2, 0, 1], room_index: null, portal_index: 0,
        door: { starts_locked: false, can_break: true } },
      { index: 2, entity_type: "CEntityDef", archetype_name: "lamp",
        position: [-3, 2, 2], room_index: 1, portal_index: null, door: null },
    ],
  },
  reconstructed: {
    archetype_name: "test_interior",
    rooms: [
      { room_index: 0, name: "limbo", entity_indices: [0],
        door_entity_indices: [], portal_indices: [0] },
      { room_index: 1, name: "living", entity_indices: [2],
        door_entity_indices: [], portal_indices: [0] },
    ],
    portal_count: 1, door_entity_indices: [1], unassigned_entity_indices: [1],
  },
  collision: { refs: [], diagnostics: [] },
  validation: [],
};

const tree = m.buildHierarchy(report);
check("hierarchy root", tree.id === "interior" && tree.label.includes("test_interior"));
check("hierarchy rooms", tree.children[0].id === "room:0" && tree.children[1].id === "room:1");
check("room entities", tree.children[1].children[0].id === "entity:2");
check("portals node", tree.children[2].id === "portals" && tree.children[2].children.length === 1);
check("doors node", tree.children[3].children[0].label.includes("(door)"));
check("unassigned node", tree.children[4].children[0].id === "entity:1");

let state = m.defaultInteriorState("test_interior");
check("default visible", m.roomVisible(state, 0) && m.roomVisible(state, 1));
state = m.toggleRoom(state, 1);
check("hide room", m.roomVisible(state, 0) && !m.roomVisible(state, 1));
state = m.toggleRoom(state, 1);
check("show room again", m.roomVisible(state, 1));
state = m.isolateRoom(state, 1);
check("isolate", !m.roomVisible(state, 0) && m.roomVisible(state, 1));
state = m.isolateRoom(state, null);
check("exit isolate", m.roomVisible(state, 0));

const round = m.parseInteriorState(m.serializeInteriorState(
  { ...state, hiddenRooms: [0], selected: "portal:0", showDoors: false }));
check("json round-trip", round.hiddenRooms[0] === 0
  && round.selected === "portal:0" && round.showDoors === false
  && round.archetypeName === "test_interior");
let threw = false;
try { m.parseInteriorState('{"version":99}'); } catch { threw = true; }
check("bad version rejected", threw);

console.log(`interior: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
