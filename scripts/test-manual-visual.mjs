// Regression: temuan manual visual Bent 2027-01-01.
// 1. Resource GTA V Browser tidak bisa scroll.
// 2. Models 3D Explorer tidak bisa scroll (.viewer-list tanpa CSS).
// 3. Grid/Axes 3D Explorer lebih sempit dari Mapping Studio.
import { readFileSync } from "node:fs";
import assert from "node:assert";

const css = readFileSync("src/styles/theme.css", "utf8");
const gta5 = readFileSync("src/views/gta5.ts", "utf8");
const viewer = readFileSync("src/three/viewer.ts", "utf8");
const studio = readFileSync("src/three/studio.ts", "utf8");
const viewport = readFileSync("src/studio/viewport.ts", "utf8");

let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

// 2. .viewer-list flex column min-height 0, .model-list scroll.
const viewerList = css.match(/\.viewer-list \{([^}]*)\}/)?.[1] ?? "";
ok(/flex:\s*1/.test(viewerList), ".viewer-list flex:1");
ok(/min-height:\s*0/.test(viewerList), ".viewer-list min-height:0");
ok(/flex-direction:\s*column/.test(viewerList), ".viewer-list column");
const modelList = css.match(/\.model-list \{([^}]*)\}/)?.[1] ?? "";
ok(/overflow-y:\s*auto/.test(modelList), ".model-list overflow-y auto");
ok(/min-height:\s*0/.test(modelList), ".model-list min-height:0");

// 1. Tabel resource dibungkus kontainer scroll.
ok(gta5.includes('class: "gta5-resource-scroll"'), "gta5 scroll wrapper dipakai");
const scroll = css.match(/\.gta5-resource-scroll \{([^}]*)\}/)?.[1] ?? "";
ok(/overflow:\s*auto/.test(scroll), ".gta5-resource-scroll overflow auto");
ok(/max-height:/.test(scroll), ".gta5-resource-scroll max-height");

// 3. Grid viewer = studio: step 1, fadeEnd GRID_FADE_END_MIN (240),
// fadeStart 0.55x, axes 4 (sama studio), bukan GridHelper 20/axes 2.
ok(viewport.includes("GRID_FADE_END_MIN = 240"), "studio fadeEnd min 240");
ok(studio.includes("new THREE.AxesHelper(4)"), "studio axes 4");
ok(viewer.includes("new THREE.AxesHelper(4)"), "viewer axes 4");
ok(!viewer.includes("GridHelper(20"), "viewer bukan GridHelper sempit");
ok(viewer.includes("uFadeEnd: { value: 240 }"), "viewer fadeEnd 240");
ok(viewer.includes("uFadeStart: { value: 132 }"), "viewer fadeStart 0.55*240");
ok(viewer.includes("uStep: { value: 1 }"), "viewer grid step 1");
ok(viewer.includes("PlaneGeometry(480, 480)"), "viewer grid plane 480");

// 4. Inspector GTA V tidak bisa scroll; host saudara sama (convert/
// queue/history/MLO/interior) + panel tidak menyusut di .view flex.
for (const host of ["inspectorHost", "convertHost", "queueHost",
  "historyHost", "mloHost", "interiorHost"]) {
  ok(gta5.includes(`const ${host} = el("div", { class: "gta5-panel-scroll" })`),
    `${host} scroll wrapper`);
}
const panelScroll = css.match(/\.gta5-panel-scroll \{([^}]*)\}/)?.[1] ?? "";
ok(/overflow-y:\s*auto/.test(panelScroll), ".gta5-panel-scroll overflow-y auto");
ok(/max-height:/.test(panelScroll), ".gta5-panel-scroll max-height");
ok(/min-height:\s*0/.test(panelScroll), ".gta5-panel-scroll min-height:0");
const noShrink = css.match(/\.gta5-no-shrink \{([^}]*)\}/)?.[1] ?? "";
ok(/flex-shrink:\s*0/.test(noShrink), ".gta5-no-shrink flex-shrink:0");
ok((gta5.match(/gta5-no-shrink/g) ?? []).length >= 4,
  "grid + panel convert/MLO/interior no-shrink");

// 5. Halaman GTA V tidak bisa scroll: root tanpa .view, panel Konversi
// Phase 14 di bawah terpotong shell. Root wajib .view.gta5-view,
// anak langsung natural height, .view sendiri overflow auto.
ok(gta5.includes('replace(container, el("div", { class: "view gta5-view" }'),
  "gta5 root .view.gta5-view");
const viewCss = css.match(/^\.view \{([^}]*)\}/m)?.[1] ?? "";
ok(/overflow:\s*auto/.test(viewCss), ".view overflow auto");
ok(/min-height:\s*0/.test(viewCss), ".view min-height:0");
ok(/flex:\s*1/.test(viewCss), ".view flex:1 dalam route-host");
const routeHost = css.match(/\.route-host \{([^}]*)\}/)?.[1] ?? "";
ok(/min-height:\s*0/.test(routeHost), ".route-host min-height:0");
const gta5View = css.match(/\.gta5-view \{([^}]*)\}/)?.[1] ?? "";
ok(/overflow-y:\s*auto/.test(gta5View), ".gta5-view overflow-y auto");
const gta5Children = css.match(/\.gta5-view > \* \{([^}]*)\}/)?.[1] ?? "";
ok(/flex:\s*none/.test(gta5Children), ".gta5-view anak natural height");
// Audit shell sama: view lain sudah punya root .view/viewer-shell.
for (const f of ["dashboard", "objects", "textures", "collision",
  "favorites", "assets", "ide", "settings"]) {
  const src = readFileSync(`src/views/${f}.ts`, "utf8");
  ok(src.includes('class: "view'), `${f} root .view`);
}
ok(readFileSync("src/views/viewer.ts", "utf8").includes('class: "viewer-shell"'),
  "viewer root .viewer-shell");

console.log(`manual-visual: ${n} checks LULUS`);
