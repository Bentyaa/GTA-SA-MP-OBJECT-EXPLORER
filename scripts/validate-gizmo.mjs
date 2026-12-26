// Phase 5 — full gizmo mouse validation (Windows, via CDP).
//
// Drives the REAL TransformControls gizmo in #/studio with CDP mouse events
// (Input.dispatchMouseEvent): press on the handle point returned by the
// debug hook gizmoProbe(spec), drag to its drag point, release, then assert
// the GTA-space transform changed on the semantically correct axis.
//
// Probe contract (Phase 5):
//   gizmoProbe({mode:'translate'|'rotate'|'scale',
//               axis:'x'|'y'|'z'|'uniform', pixels?, angleDeg?})
//     -> {cx, cy, pressX, pressY, dragX, dragY, mode, axis, space} | null
//   (legacy gizmoProbe('x', 45) -> {cx, cy, tx, ty} still exists; not used here)
//
// Axis mapping Three -> GTA: Three X = GTA X, Three Y = GTA Z,
// Three Z = -GTA Y. So, dragging outward (+axis):
//   translate x -> GTA x increases;  translate y -> GTA z increases;
//   translate z -> GTA y DECREASES (opposite direction).
//   rotate x -> rx, rotate y -> rz, rotate z -> ry (dominant component).
//   scale x -> sx, scale y -> sy, scale z -> sz (local axes); uniform -> sx=sy=sz.
// Local space: object rz=90, translate local x -> GTA y increases.
//
// Cases: translate x/y/z world, rotate x/y/z, scale x/y/z, uniform scale,
// local translate, multi-select (2 objects, equal delta, single undo).
// Every case also checks undo restores and redo re-applies.
//
// WARNING: the script clears the current studio scene (clearScene) and
// clears it again at the end. It never deletes saved scenes. Run it with a
// disposable scene open.
//
// Usage: node scripts/validate-gizmo.mjs [--entry flowera.dff] [--model-id 325]
// Exit codes: 0 all cases pass · 1 a case failed · 2 CDP prerequisite missing
//             (no report written).

import { resolve } from "node:path";
import {
  CDP_FLAG_SPEC,
  CDP_USAGE,
  VALIDATION_DIR,
  connectCdp,
  gotoStudio,
  parseFlags,
  runMain,
  sleep,
  writeJson,
} from "./lib-cdp.mjs";

const USAGE = `validate-gizmo.mjs — validasi mouse gizmo penuh di #/studio (CDP)

Usage:
  node scripts/validate-gizmo.mjs [flags]

Flags:
  --entry <name>      Entry DFF objek uji (default flowera.dff)
  --model-id <n>      Model ID objek uji (default 325; -1 = tanpa ID)
${CDP_USAGE}

PERINGATAN: scene studio yang sedang terbuka dibersihkan (clearScene) di awal
dan akhir; scene tersimpan tidak dihapus. Jalankan dengan scene sekali pakai.
Hasil: validation/gizmo-validation.json + validation/gizmo-validation.png.`;

const flags = parseFlags(
  process.argv.slice(2),
  {
    ...CDP_FLAG_SPEC,
    entry: { type: "string", default: "flowera.dff" },
    "model-id": { type: "number", default: 325 },
  },
  USAGE,
);

const BASE = { x: 0, y: 0, z: 1, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1 };
const POS = ["x", "y", "z"];
const ROT = ["rx", "ry", "rz"];
const SCL = ["sx", "sy", "sz"];

const delta = (before, after, keys) =>
  Object.fromEntries(keys.map((k) => [k, +(after[k] - before[k]).toFixed(6)]));
const near = (a, b, eps) => Math.abs(a - b) <= eps;

/**
 * Assert one dominant GTA field moved (optionally with sign) and the sibling
 * fields of the same group stayed ~still. Returns list of failure strings.
 */
function assertDominant(caseName, d, group, field, { min, sign = 0, otherTol }) {
  const failures = [];
  const value = d[field];
  if (Math.abs(value) < min) {
    failures.push(`${caseName}: GTA ${field} berubah ${value}, di bawah ambang ${min}`);
  }
  if (sign !== 0 && Math.sign(value) !== sign) {
    failures.push(
      `${caseName}: GTA ${field} berubah ${value}, arah salah (diharapkan ${sign > 0 ? "naik" : "turun"} ` +
        `untuk drag keluar sepanjang sumbu probe)`,
    );
  }
  for (const other of group) {
    if (other === field) continue;
    if (Math.abs(d[other]) > otherTol) {
      failures.push(`${caseName}: GTA ${other} ikut berubah ${d[other]} (toleransi ${otherTol})`);
    }
  }
  return failures;
}

function assertUndoRedo(caseName, before, after, afterUndo, afterRedo, keys, eps = 1e-3) {
  const failures = [];
  for (const k of keys) {
    if (!near(afterUndo[k], before[k], eps)) {
      failures.push(`${caseName}: undo tidak mengembalikan ${k} (${afterUndo[k]} != ${before[k]})`);
    }
    if (!near(afterRedo[k], after[k], eps)) {
      failures.push(`${caseName}: redo tidak mengembalikan ${k} ke hasil drag (${afterRedo[k]} != ${after[k]})`);
    }
  }
  return failures;
}

await runMain("validate-gizmo", async () => {
  const cdp = await connectCdp({ host: flags["cdp-host"], port: flags["cdp-port"] });
  const cases = [];
  let setupDone = false;
  try {
    await gotoStudio(cdp);
    const modelId = flags["model-id"] < 0 ? null : flags["model-id"];
    const setup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const id = await d.addObject(${JSON.stringify(flags.entry)}, {
        modelId: ${JSON.stringify(modelId)},
        at: [0, 0, 1],
      });
      const tpl = await d.loadTemplate(${JSON.stringify(flags.entry)});
      d.select([id]);
      d.frame();
      return { id, tpl, state: d.state(), items: d.items() };
    })()`);
    setupDone = true;
    if (!setup.id || setup.items.length !== 1) {
      throw new Error(`setup gagal: ${JSON.stringify(setup)}`);
    }
    const id = setup.id;
    await sleep(700);

    const itemOf = async (itemId) =>
      cdp.eval(`window.__objectExplorerStudio.items().find((i) => i.instanceId === ${JSON.stringify(itemId)})`);

    async function runCase(def) {
      const record = { name: def.name, mode: def.mode, axis: def.axis, space: def.space, failures: [] };
      cases.push(record);
      const base = { ...BASE, ...(def.base ?? {}) };
      await cdp.eval(`(() => {
        const d = window.__objectExplorerStudio;
        d.transform(${JSON.stringify(id)}, ${JSON.stringify(base)});
        d.select([${JSON.stringify(id)}]);
        d.setMode(${JSON.stringify(def.mode)}, ${JSON.stringify(def.space)});
      })()`);
      await sleep(350);
      const before = await itemOf(id);
      record.before = before;
      const probe = await cdp.eval(
        `window.__objectExplorerStudio.gizmoProbe(${JSON.stringify(def.probe)})`,
      );
      record.probe = probe;
      const probeOk =
        probe &&
        [probe.pressX, probe.pressY, probe.dragX, probe.dragY].every((v) => Number.isFinite(v));
      if (!probeOk) {
        record.failures.push(
          `${def.name}: gizmoProbe(${JSON.stringify(def.probe)}) mengembalikan ${JSON.stringify(probe)} — ` +
            "kontrak probe Phase 5 {pressX,pressY,dragX,dragY} belum tersedia/valid",
        );
        return record;
      }
      if (probe.mode !== def.mode || probe.axis !== def.axis) {
        record.failures.push(
          `${def.name}: probe mode/axis ${probe.mode}/${probe.axis} != diminta ${def.mode}/${def.axis}`,
        );
      }
      await cdp.drag(probe.pressX, probe.pressY, probe.dragX, probe.dragY, 10);
      const after = await itemOf(id);
      const readBack = await cdp.eval(
        `window.__objectExplorerStudio.readBack(${JSON.stringify(id)})`,
      );
      record.after = after;
      record.readBack = readBack;
      record.deltaPos = delta(before, after, POS);
      record.deltaRot = delta(before, after, ROT);
      record.deltaScale = delta(before, after, SCL);
      record.failures.push(...def.assert(record));

      const undoLabel = await cdp.eval(`window.__objectExplorerStudio.undo()`);
      await sleep(200);
      const afterUndo = await itemOf(id);
      const redoLabel = await cdp.eval(`window.__objectExplorerStudio.redo()`);
      await sleep(200);
      const afterRedo = await itemOf(id);
      record.undoLabel = undoLabel;
      record.redoLabel = redoLabel;
      record.afterUndo = afterUndo;
      record.afterRedo = afterRedo;
      if (!undoLabel) record.failures.push(`${def.name}: undo tidak ada label (drag bukan satu langkah history?)`);
      record.failures.push(
        ...assertUndoRedo(def.name, before, after, afterUndo, afterRedo, [...POS, ...ROT, ...SCL], 2e-3),
      );
      console.log(
        `${record.failures.length === 0 ? "ok  " : "FAIL"} ${def.name}: ` +
          `dPos=${JSON.stringify(record.deltaPos)} dRot=${JSON.stringify(record.deltaRot)} dScale=${JSON.stringify(record.deltaScale)}`,
      );
      for (const f of record.failures) console.error(`     ${f}`);
      return record;
    }

    const translateCase = (axis, field, sign) => ({
      name: `translate-${axis}-world`,
      mode: "translate",
      axis,
      space: "world",
      probe: { mode: "translate", axis, pixels: 70 },
      assert: (r) =>
        assertDominant(r.name, r.deltaPos, POS, field, {
          min: 0.05,
          sign,
          otherTol: Math.max(0.02, Math.abs(r.deltaPos[field]) * 0.05),
        }),
    });
    const rotateCase = (axis, field) => ({
      name: `rotate-${axis}-world`,
      mode: "rotate",
      axis,
      space: "world",
      probe: { mode: "rotate", axis, angleDeg: 40 },
      // Sign is not asserted: the tangential drag direction is the probe's
      // choice. The dominant GTA component must be the mapped one.
      assert: (r) =>
        assertDominant(r.name, r.deltaRot, ROT, field, { min: 1, otherTol: 0.5 }),
    });
    const scaleCase = (axis, field) => ({
      name: `scale-${axis}-world`,
      mode: "scale",
      axis,
      space: "world",
      probe: { mode: "scale", axis, pixels: 70 },
      assert: (r) =>
        assertDominant(r.name, r.deltaScale, SCL, field, { min: 0.02, sign: 1, otherTol: 0.01 }),
    });

    // Three X = GTA x (+), Three Y = GTA z (+), Three Z = -GTA y (drag out => y turun).
    await runCase(translateCase("x", "x", 1));
    await runCase(translateCase("y", "z", 1));
    await runCase(translateCase("z", "y", -1));
    await runCase(rotateCase("x", "rx"));
    await runCase(rotateCase("y", "rz"));
    await runCase(rotateCase("z", "ry"));
    await runCase(scaleCase("x", "sx"));
    // Scale handles are local: probe axis y/z map to item sy/sz (local GTA axes).
    await runCase(scaleCase("y", "sy"));
    await runCase(scaleCase("z", "sz"));
    await runCase({
      name: "scale-uniform-world",
      mode: "scale",
      axis: "uniform",
      space: "world",
      probe: { mode: "scale", axis: "uniform", pixels: 70 },
      assert: (r) => {
        const failures = [];
        for (const k of SCL) {
          if (r.deltaScale[k] < 0.02) failures.push(`${r.name}: ${k} berubah ${r.deltaScale[k]} (< 0.02)`);
        }
        const spread = Math.max(...SCL.map((k) => r.deltaScale[k])) - Math.min(...SCL.map((k) => r.deltaScale[k]));
        if (spread > 0.02) failures.push(`${r.name}: sx/sy/sz tidak berubah bersama (spread ${spread})`);
        return failures;
      },
    });
    await runCase({
      name: "translate-x-local-rz90",
      mode: "translate",
      axis: "x",
      space: "local",
      base: { rz: 90 },
      probe: { mode: "translate", axis: "x", pixels: 70 },
      // Local X of an object with GTA rz=90 points along GTA +Y.
      assert: (r) =>
        assertDominant(r.name, r.deltaPos, POS, "y", {
          min: 0.05,
          sign: 1,
          otherTol: Math.max(0.02, Math.abs(r.deltaPos.y) * 0.05),
        }),
    });

    // Screenshot with a visible gizmo before the multi-select case.
    await cdp.eval(`(() => {
      const d = window.__objectExplorerStudio;
      d.transform(${JSON.stringify(id)}, ${JSON.stringify(BASE)});
      d.select([${JSON.stringify(id)}]);
      d.setMode("translate", "world");
    })()`);
    await sleep(400);
    const shot = await cdp.screenshot(resolve(VALIDATION_DIR, "gizmo-validation.png"));

    // Multi-select: two objects, translate X, equal delta, one undo for both.
    const multi = { name: "translate-x-multi-2", mode: "translate", axis: "x", space: "world", failures: [] };
    cases.push(multi);
    const multiSetup = await cdp.eval(`(async () => {
      const d = window.__objectExplorerStudio;
      d.clearScene();
      const a = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: ${JSON.stringify(modelId)}, at: [0, 0, 1] });
      const b = await d.addObject(${JSON.stringify(flags.entry)}, { modelId: ${JSON.stringify(modelId)}, at: [4, 0, 1] });
      await d.loadTemplate(${JSON.stringify(flags.entry)});
      d.transform(a, ${JSON.stringify(BASE)});
      d.transform(b, ${JSON.stringify({ ...BASE, x: 4 })});
      d.select([a, b]);
      d.setMode("translate", "world");
      d.frame();
      return { a, b, items: d.items(), state: d.state() };
    })()`);
    await sleep(500);
    multi.before = multiSetup.items;
    const multiProbe = await cdp.eval(
      `window.__objectExplorerStudio.gizmoProbe(${JSON.stringify({ mode: "translate", axis: "x", pixels: 70 })})`,
    );
    multi.probe = multiProbe;
    if (!multiProbe || ![multiProbe.pressX, multiProbe.dragX].every(Number.isFinite)) {
      multi.failures.push(`translate-x-multi-2: probe tidak valid: ${JSON.stringify(multiProbe)}`);
    } else {
      await cdp.drag(multiProbe.pressX, multiProbe.pressY, multiProbe.dragX, multiProbe.dragY, 10);
      const afterItems = await cdp.eval(`window.__objectExplorerStudio.items()`);
      multi.after = afterItems;
      const deltas = afterItems.map((item, i) => delta(multi.before[i], item, POS));
      multi.deltas = deltas;
      for (const [i, d] of deltas.entries()) {
        if (d.x < 0.05) multi.failures.push(`translate-x-multi-2: objek ${i} GTA x berubah ${d.x} (< 0.05 atau arah salah)`);
        if (Math.abs(d.y) > 0.02 || Math.abs(d.z) > 0.02) {
          multi.failures.push(`translate-x-multi-2: objek ${i} ikut bergeser y/z ${JSON.stringify(d)}`);
        }
      }
      if (deltas.length === 2 && Math.abs(deltas[0].x - deltas[1].x) > 0.02) {
        multi.failures.push(
          `translate-x-multi-2: delta x tidak sama (${deltas[0].x} vs ${deltas[1].x})`,
        );
      }
      multi.undoLabel = await cdp.eval(`window.__objectExplorerStudio.undo()`);
      await sleep(200);
      multi.afterUndo = await cdp.eval(`window.__objectExplorerStudio.items()`);
      multi.afterUndo.forEach((item, i) => {
        if (!near(item.x, multi.before[i].x, 2e-3)) {
          multi.failures.push(
            `translate-x-multi-2: satu undo tidak mengembalikan objek ${i} (x=${item.x}, semula ${multi.before[i].x})`,
          );
        }
      });
      multi.redoLabel = await cdp.eval(`window.__objectExplorerStudio.redo()`);
      await sleep(200);
      multi.afterRedo = await cdp.eval(`window.__objectExplorerStudio.items()`);
      multi.afterRedo.forEach((item, i) => {
        if (!near(item.x, afterItems[i].x, 2e-3)) {
          multi.failures.push(`translate-x-multi-2: redo objek ${i} x=${item.x}, hasil drag ${afterItems[i].x}`);
        }
      });
    }
    console.log(
      `${multi.failures.length === 0 ? "ok  " : "FAIL"} translate-x-multi-2: deltas=${JSON.stringify(multi.deltas ?? null)}`,
    );
    for (const f of multi.failures) console.error(`     ${f}`);

    const failures = cases.flatMap((c) => c.failures);
    const report = {
      generatedAt: new Date().toISOString(),
      entry: flags.entry,
      modelId,
      axisMapping: "Three X=GTA X, Three Y=GTA Z, Three Z=-GTA Y",
      setup: { template: setup.tpl, state: setup.state },
      screenshot: shot,
      cases,
      failureCount: failures.length,
      failures,
    };
    const jsonPath = writeJson(resolve(VALIDATION_DIR, "gizmo-validation.json"), report);
    console.log(JSON.stringify({ cases: cases.length, failures: failures.length, json: jsonPath, screenshot: shot.file }, null, 2));
    return failures.length > 0 ? 1 : 0;
  } finally {
    if (setupDone) {
      try {
        await cdp.eval(`window.__objectExplorerStudio && window.__objectExplorerStudio.clearScene()`);
      } catch {
        // app may already be gone; cleanup is best-effort
      }
    }
    cdp.close();
  }
});
