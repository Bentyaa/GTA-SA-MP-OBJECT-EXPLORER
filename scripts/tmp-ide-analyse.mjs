import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
const root = "D:/GTA/GTA SAMP ORI";
const gta = readFileSync(root + "/data/gta.dat", "latin1");
const refs = [...gta.matchAll(/^IDE\s+(.+?)\s*$/gim)].map(m => m[1].trim());
let total = 0; const ids = new Map(); const files = [];
for (const ref of refs) {
  const p = resolve(root, ref.replace(/\\/g, "/"));
  if (!existsSync(p)) { files.push({ ref, missing: true }); continue; }
  const text = readFileSync(p, "latin1");
  let section = ""; let count = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    if (line.toLowerCase() === "end") { section = ""; continue; }
    if (!line.includes(",") && !/^[-\d.]+$/.test(line)) { section = line.toLowerCase(); continue; }
    if (!["objs","tobj","anim","weap","hier"].includes(section)) continue;
    const f = line.split(",").map(s => s.trim());
    const id = Number(f[0]);
    if (!Number.isInteger(id) || id < 0) continue;
    count++; total++;
    if (!ids.has(id)) ids.set(id, []);
    ids.get(id).push(ref + ":" + f[1]);
  }
  files.push({ ref, count });
}
const dups = [...ids.entries()].filter(([, v]) => v.length > 1);
console.log(JSON.stringify({ refs: refs.length, missing: files.filter(f => f.missing).map(f => f.ref), filesWithModels: files.filter(f => f.count > 0).length, totalLines: total, uniqueIds: ids.size, duplicateIds: dups.length, dupSample: dups.slice(0, 8), minId: Math.min(...ids.keys()), maxId: Math.max(...ids.keys()) }, null, 1));
// SAMP.ide analysis
const samp = readFileSync(root + "/SAMP/SAMP.ide", "latin1");
let ssec = "", scount = 0, sids = new Set(), smin = 1e9, smax = 0; const sOverlap = [];
for (const raw of samp.split(/\r?\n/)) {
  const line = raw.split("#")[0].trim();
  if (!line) continue;
  if (line.toLowerCase() === "end") { ssec = ""; continue; }
  if (!line.includes(",") && !/^[-\d.]+$/.test(line)) { ssec = line.toLowerCase(); continue; }
  if (!["objs","tobj","anim"].includes(ssec)) continue;
  const f = line.split(",").map(s => s.trim());
  const id = Number(f[0]);
  if (!Number.isInteger(id) || id < 0) continue;
  scount++; sids.add(id); smin = Math.min(smin, id); smax = Math.max(smax, id);
  if (ids.has(id)) sOverlap.push(id + ":" + f[1] + " vs " + ids.get(id)[0]);
}
console.log(JSON.stringify({ sampLines: scount, sampUnique: sids.size, sampMin: smin, sampMax: smax, overlapsWithMap: sOverlap.length, overlapSample: sOverlap.slice(0, 6) }, null, 1));
