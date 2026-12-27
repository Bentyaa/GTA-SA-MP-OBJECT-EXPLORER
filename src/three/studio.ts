// Mapping Studio 3D engine (Three.js 0.188).
//
// Responsibilities:
//  * renderer / camera / OrbitControls / TransformControls setup
//  * GLB template cache (one parse per model, instances share geometry+materials)
//  * per-instance Object3D groups that mirror SceneItem GTA-space transforms
//  * picking, selection helpers, grid/axes, on-demand rendering
//
// All positions/rotations are converted through src/lib/coords.ts — never
// written to Pawn from Three coordinates directly.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { gtaTransformToThree, threeToGtaTransform, threeToGtaPosition } from "../lib/coords";
import type { SceneItem, TransformValues } from "../studio/model";

export type GizmoMode = "translate" | "rotate" | "scale";
export type TransformSpaceMode = "world" | "local";
export type GizmoAxis = "x" | "y" | "z" | "uniform";

export interface GizmoProbeSpec {
  mode: GizmoMode;
  axis: GizmoAxis;
  /** Drag length in screen pixels (translate/scale/uniform). */
  pixels?: number;
  /** Drag angle in degrees (rotate). */
  angleDeg?: number;
}

export interface GizmoProbeResult {
  cx: number;
  cy: number;
  pressX: number;
  pressY: number;
  dragX: number;
  dragY: number;
  /** Back-compat aliases for the drag target. */
  tx: number;
  ty: number;
  mode: GizmoMode;
  axis: GizmoAxis;
  space: TransformSpaceMode;
}

export interface InstancedInfo {
  activeEntries: number;
  instancedItems: number;
  instancedMeshes: number;
  threshold: number;
}
export type StudioCameraPreset = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";

export interface TemplateStats {
  meshes: number;
  triangles: number;
  vertices: number;
  materials: number;
  textures: number;
}

export interface StudioSnap {
  translate: number | null;
  rotate: number | null;
  scale: number | null;
}

export interface StudioEvents {
  /** Picking changed the selection. `ids` is the full new selection. */
  onSelectionChange(ids: string[]): void;
  onTransformStart(ids: string[]): void;
  /** Live transform while dragging (doc should be updated, no history yet). */
  onTransformLive(ids: string[]): void;
  /** Drag finished; `before` holds GTA-space values captured at drag start. */
  onTransformCommit(ids: string[], label: string, before: Map<string, TransformValues>): void;
  onError(message: string): void;
}

interface TemplatePrimitive {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  localMatrix: THREE.Matrix4;
}

interface Template {
  root: THREE.Group;
  stats: TemplateStats;
  refs: number;
  disposed: boolean;
  primitives: TemplatePrimitive[];
  /** Template-space AABB (union of primitive geometry boxes). */
  localBox: THREE.Box3;
  /** InstancedMesh cannot carry material arrays/groups; such templates stay per-instance. */
  hasMaterialArray: boolean;
}

interface InstancedEntryState {
  meshes: THREE.InstancedMesh[];
  capacity: number;
  slotToId: string[];
}

interface DragStart {
  id: string;
  matrix: THREE.Matrix4;
}

const BACKGROUND = 0x07080c;
const SELECT_COLOR = 0x35e0d6;
const TEMPLATE_LIMIT = 32;
const MAX_SELECTION_HELPERS = 100;
const MIN_SCALE = 0.01;
/** Duplicates of one entry at/above this count render via InstancedMesh. */
const INSTANCED_THRESHOLD = 64;
/** Hysteresis: an instanced entry falls back below half the threshold. */
const INSTANCED_RELEASE = INSTANCED_THRESHOLD / 2;

function round6(value: number): number {
  const out = Math.round(value * 1e6) / 1e6;
  return out === 0 ? 0 : out;
}

function clampScale(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  if (!Number.isFinite(abs) || abs < MIN_SCALE) return sign * MIN_SCALE;
  return value;
}

function templateStatsOf(root: THREE.Object3D): TemplateStats {
  let meshes = 0;
  let triangles = 0;
  let vertices = 0;
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    meshes += 1;
    const geo = obj.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute("position");
    if (pos) vertices += pos.count;
    if (geo.index) triangles += geo.index.count / 3;
    else if (pos) triangles += pos.count / 3;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      materials.add(m);
      const std = m as THREE.MeshStandardMaterial;
      for (const t of [std.map, std.normalMap, std.emissiveMap, std.roughnessMap, std.metalnessMap]) {
        if (t) textures.add(t);
      }
    }
  });
  return {
    meshes,
    triangles: Math.round(triangles),
    vertices,
    materials: materials.size,
    textures: textures.size,
  };
}

function templatePrimitivesOf(root: THREE.Group): {
  primitives: TemplatePrimitive[];
  localBox: THREE.Box3;
  hasMaterialArray: boolean;
} {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const primitives: TemplatePrimitive[] = [];
  const localBox = new THREE.Box3();
  let hasMaterialArray = false;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geometry = obj.geometry as THREE.BufferGeometry;
    if (!geometry.getAttribute("position")) return;
    if (Array.isArray(obj.material)) {
      hasMaterialArray = true;
      return;
    }
    const localMatrix = rootInverse.clone().multiply(obj.matrixWorld);
    primitives.push({ geometry, material: obj.material, localMatrix });
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (geometry.boundingBox) {
      localBox.union(geometry.boundingBox.clone().applyMatrix4(localMatrix));
    }
  });
  return { primitives, localBox, hasMaterialArray };
}

export class Studio3D {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private orbit: OrbitControls;
  private transform: TransformControls;
  private anchor: THREE.Object3D;
  private grid: THREE.GridHelper;
  private axes: THREE.AxesHelper;
  private loadGlb: (entryName: string) => Promise<ArrayBuffer>;
  private events: StudioEvents;

  private templates = new Map<string, Template>();
  private templatePromises = new Map<string, Promise<Template | null>>();
  private items = new Map<string, THREE.Group>();
  private instanced = new Map<string, InstancedEntryState>();
  private entryCounts = new Map<string, number>();
  private dirtyInstanced = new Set<string>();
  private instancedFlushQueued = false;
  private helpers: THREE.BoxHelper[] = [];
  private selection: string[] = [];

  private raycaster = new THREE.Raycaster();
  private pointerDown: { x: number; y: number } | null = null;
  private gizmoEngaged = false;
  private transformDragging = false;

  private dragIds: string[] = [];
  private dragBefore: Map<string, TransformValues> | null = null;
  private dragStart: DragStart[] = [];
  private anchorStart = {
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    scale: new THREE.Vector3(1, 1, 1),
  };

  private gridVisible = true;
  private gridSize = 100;
  private gridStep = 1;
  private r3fIdle = true;
  private rafHandle = 0;
  private resizeObserver: ResizeObserver;
  private disposed = false;
  private tmpVec = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();
  private tmpScale = new THREE.Vector3();

  constructor(
    container: HTMLElement,
    loadGlb: (entryName: string) => Promise<ArrayBuffer>,
    events: StudioEvents,
  ) {
    this.container = container;
    this.loadGlb = loadGlb;
    this.events = events;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKGROUND);

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);
    this.camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 20000);
    this.camera.position.set(26, 20, 30);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = false;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.tabIndex = 0;
    container.appendChild(this.renderer.domElement);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.1;
    this.orbit.rotateSpeed = 0.85;
    this.orbit.zoomSpeed = 1.0;
    this.orbit.panSpeed = 0.9;
    this.orbit.minDistance = 0.2;
    this.orbit.maxDistance = 9000;
    this.orbit.target.set(0, 0, 0);
    this.orbit.addEventListener("change", () => this.requestRender());

    // Lighting — no shadow maps so hundreds of instances stay cheap.
    const ambient = new THREE.AmbientLight(0xffffff, 0.75);
    const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x20242e, 0.7);
    const key = new THREE.DirectionalLight(0xffffff, 2.0);
    key.position.set(30, 60, 40);
    const fill = new THREE.DirectionalLight(0x88aaff, 0.55);
    fill.position.set(-30, 20, -35);
    this.scene.add(ambient, hemi, key, fill);

    this.grid = this.createGrid();
    this.scene.add(this.grid);

    this.axes = new THREE.AxesHelper(4);
    this.scene.add(this.axes);

    this.anchor = new THREE.Object3D();
    this.anchor.name = "studio-gizmo-anchor";
    this.scene.add(this.anchor);

    this.transform = new TransformControls(this.camera, this.renderer.domElement);
    this.transform.setSize(0.85);
    this.transform.addEventListener("dragging-changed", (event) => {
      const dragging = Boolean((event as { value?: unknown }).value);
      this.transformDragging = dragging;
      this.orbit.enabled = !dragging;
    });
    this.transform.addEventListener("mouseDown", () => {
      this.gizmoEngaged = true;
      this.beginDrag();
    });
    this.transform.addEventListener("objectChange", () => {
      if (this.transformDragging) this.applyDrag();
    });
    this.transform.addEventListener("mouseUp", () => {
      this.endDrag();
      window.setTimeout(() => {
        this.gizmoEngaged = false;
      }, 0);
    });
    this.scene.add(this.transform.getHelper());

    this.renderer.domElement.addEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.requestRender();
  }

  // ------------------------------------------------------------- render loop

  private requestRender(): void {
    if (this.disposed || !this.r3fIdle) {
      return;
    }
    this.r3fIdle = false;
    this.rafHandle = requestAnimationFrame(() => {
      this.r3fIdle = true;
      this.flushInstanced();
      this.orbit.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  resize(): void {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.requestRender();
  }

  /** Forces one synchronous render (used by validation scripts). */
  renderNow(): void {
    this.flushInstanced();
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);
  }

  // ----------------------------------------------------------- grid / axes

  private createGrid(): THREE.GridHelper {
    const divisions = Math.max(1, Math.min(400, Math.round(this.gridSize / this.gridStep)));
    const grid = new THREE.GridHelper(this.gridSize, divisions, 0x35e0d6, 0x2a3446);
    const mat = grid.material as THREE.Material;
    mat.transparent = true;
    mat.opacity = 0.42;
    mat.depthWrite = false;
    grid.position.y = 0;
    grid.visible = this.gridVisible;
    return grid;
  }

  private rebuildGrid(): void {
    this.scene.remove(this.grid);
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.grid = this.createGrid();
    this.scene.add(this.grid);
    this.requestRender();
  }

  setGrid(visible: boolean, size: number, step: number): void {
    const nextSize = Math.max(1, Math.min(5000, size));
    const nextStep = Math.max(0.1, Math.min(nextSize, step));
    const changed = nextSize !== this.gridSize || nextStep !== this.gridStep;
    this.gridVisible = visible;
    this.gridSize = nextSize;
    this.gridStep = nextStep;
    if (changed) {
      this.rebuildGrid();
    } else {
      this.grid.visible = visible;
      this.requestRender();
    }
  }

  setAxesVisible(visible: boolean): void {
    this.axes.visible = visible;
    this.requestRender();
  }

  // ---------------------------------------------------------------- gizmo

  setMode(mode: GizmoMode): void {
    this.transform.setMode(mode);
    this.requestRender();
  }

  getMode(): GizmoMode {
    return this.transform.mode as GizmoMode;
  }

  setSpace(space: TransformSpaceMode): void {
    this.transform.setSpace(space);
    this.requestRender();
  }

  getSpace(): TransformSpaceMode {
    return this.transform.space as TransformSpaceMode;
  }

  setSnap(snap: StudioSnap): void {
    this.transform.translationSnap =
      snap.translate !== null && snap.translate > 0 ? snap.translate : null;
    this.transform.rotationSnap =
      snap.rotate !== null && snap.rotate > 0 ? (snap.rotate * Math.PI) / 180 : null;
    this.transform.scaleSnap = snap.scale !== null && snap.scale > 0 ? snap.scale : null;
  }

  // ------------------------------------------------------------- selection

  private clearHelpers(): void {
    for (const helper of this.helpers) {
      this.scene.remove(helper);
      helper.geometry.dispose();
      (helper.material as THREE.Material).dispose();
    }
    this.helpers = [];
  }

  /** Applies a selection coming from the UI (hierarchy list, debug hook…). */
  setSelection(ids: string[]): void {
    this.selection = ids.filter((id) => this.items.has(id));
    this.clearHelpers();

    if (this.selection.length === 0) {
      this.transform.detach();
      this.anchor.position.set(0, 0, 0);
      this.anchor.quaternion.identity();
      this.anchor.scale.set(1, 1, 1);
      this.requestRender();
      return;
    }

    // Anchor: exact transform for a single item, centroid for multi-select.
    if (this.selection.length === 1) {
      const group = this.items.get(this.selection[0]);
      if (group) {
        this.anchor.position.copy(group.position);
        this.anchor.quaternion.copy(group.quaternion);
      }
    } else {
      const center = new THREE.Vector3();
      let count = 0;
      for (const id of this.selection) {
        const group = this.items.get(id);
        if (!group) continue;
        center.add(group.position);
        count += 1;
      }
      if (count > 0) center.multiplyScalar(1 / count);
      this.anchor.position.copy(center);
      this.anchor.quaternion.identity();
    }
    this.anchor.scale.set(1, 1, 1);
    this.anchor.updateMatrixWorld(true);

    if (this.selection.length > MAX_SELECTION_HELPERS) {
      const box = new THREE.Box3();
      for (const id of this.selection) {
        const group = this.items.get(id);
        if (!group || !group.visible) continue;
        box.union(this.itemBox(group));
      }
      if (!box.isEmpty()) {
        const helper = new THREE.Box3Helper(box, new THREE.Color(SELECT_COLOR));
        this.helpers.push(helper as unknown as THREE.BoxHelper);
        this.scene.add(helper);
      }
    } else {
      for (const id of this.selection) {
        const group = this.items.get(id);
        if (!group || !group.visible) continue;
        const entry = group.userData.entryName as string;
        let helper: THREE.BoxHelper;
        if (this.instanced.has(entry)) {
          // Clone children are hidden/removed; outline from template AABB.
          helper = new THREE.Box3Helper(this.itemBox(group), new THREE.Color(SELECT_COLOR)) as unknown as THREE.BoxHelper;
        } else {
          group.updateMatrixWorld(true);
          helper = new THREE.BoxHelper(group, SELECT_COLOR);
          helper.update();
        }
        this.helpers.push(helper);
        this.scene.add(helper);
      }
    }

    this.transform.attach(this.anchor);
    this.requestRender();
  }

  getSelection(): string[] {
    return [...this.selection];
  }

  // ---------------------------------------------------------------- picking

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    this.pointerDown = { x: event.clientX, y: event.clientY };
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.pointerDown) return;
    const start = this.pointerDown;
    this.pointerDown = null;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved > 4 || this.gizmoEngaged || this.transformDragging) {
      return;
    }
    const hitId = this.pickAt(event.clientX, event.clientY);
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    if (hitId === null) {
      if (!additive) this.events.onSelectionChange([]);
      return;
    }
    let next: string[];
    if (additive) {
      next = this.selection.includes(hitId)
        ? this.selection.filter((id) => id !== hitId)
        : [...this.selection, hitId];
    } else {
      next = [hitId];
    }
    this.events.onSelectionChange(next);
  };

  /** Raycast pick at client coordinates; resolves InstancedMesh slots to item ids. */
  pickAt(clientX: number, clientY: number): string | null {
    this.flushInstanced();
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    const targets: THREE.Object3D[] = [];
    for (const group of this.items.values()) {
      const entry = group.userData.entryName as string;
      if (group.visible && !this.instanced.has(entry)) targets.push(group);
    }
    for (const state of this.instanced.values()) {
      targets.push(...state.meshes);
    }
    const hits = targets.length > 0 ? this.raycaster.intersectObjects(targets, true) : [];

    for (const hit of hits) {
      const entry = hit.object.userData?.instancedEntry as string | undefined;
      if (entry && typeof hit.instanceId === "number") {
        const id = this.instanced.get(entry)?.slotToId[hit.instanceId];
        if (id && this.items.get(id)?.visible) return id;
        continue;
      }
      let node: THREE.Object3D | null = hit.object;
      let candidate: string | null = null;
      while (node) {
        const id = node.userData?.instanceId;
        if (typeof id === "string") {
          candidate = id;
          break;
        }
        node = node.parent;
      }
      if (candidate && this.items.get(candidate)?.visible) return candidate;
    }
    return null;
  }

  // ------------------------------------------------------- templates / items

  /** Parses a GLB once per entry; later instances reuse its geometry/materials. */
  async ensureTemplate(entryName: string): Promise<Template | null> {
    const existing = this.templates.get(entryName);
    if (existing && !existing.disposed) {
      // Refresh LRU position.
      this.templates.delete(entryName);
      this.templates.set(entryName, existing);
      return existing;
    }
    const pending = this.templatePromises.get(entryName);
    if (pending) return pending;

    const promise = (async (): Promise<Template | null> => {
      try {
        const buffer = await this.loadGlb(entryName);
        const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
          new GLTFLoader().parse(
            buffer,
            "",
            (loaded) => resolve(loaded as unknown as { scene: THREE.Group }),
            (err) => reject(err instanceof Error ? err : new Error(String(err))),
          );
        });
        const root = gltf.scene;
        root.updateMatrixWorld(true);
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = false;
            obj.receiveShadow = false;
          }
        });
        const { primitives, localBox, hasMaterialArray } = templatePrimitivesOf(root);
        const tpl: Template = {
          root,
          stats: templateStatsOf(root),
          refs: 0,
          disposed: false,
          primitives,
          localBox,
          hasMaterialArray,
        };
        this.templates.set(entryName, tpl);
        this.evictTemplates();
        return tpl;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.events.onError(`Gagal memuat ${entryName}: ${message}`);
        return null;
      } finally {
        this.templatePromises.delete(entryName);
      }
    })();
    this.templatePromises.set(entryName, promise);
    return promise;
  }

  private evictTemplates(): void {
    if (this.templates.size <= TEMPLATE_LIMIT) return;
    for (const [key, tpl] of Array.from(this.templates.entries())) {
      if (this.templates.size <= TEMPLATE_LIMIT) break;
      if (tpl.refs > 0) continue;
      this.templates.delete(key);
      this.disposeTemplate(tpl);
    }
  }

  private disposeTemplate(tpl: Template): void {
    if (tpl.disposed) return;
    tpl.disposed = true;
    tpl.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        for (const key of ["map", "normalMap", "emissiveMap", "roughnessMap", "metalnessMap"] as const) {
          const tex = std[key];
          if (tex) tex.dispose();
        }
        m.dispose();
      }
    });
  }

  /** World AABB of an item from its template box (works when instanced). */
  private itemBox(group: THREE.Group): THREE.Box3 {
    group.updateMatrixWorld(true);
    const tpl = group.userData.template as Template | null;
    if (tpl && !tpl.localBox.isEmpty()) {
      return tpl.localBox.clone().applyMatrix4(group.matrixWorld);
    }
    return new THREE.Box3().setFromObject(group);
  }

  // ------------------------------------------------------------ instancing

  private markInstancedDirty(entryName: string): void {
    this.dirtyInstanced.add(entryName);
    if (!this.instancedFlushQueued) {
      this.instancedFlushQueued = true;
      queueMicrotask(() => {
        this.instancedFlushQueued = false;
        this.flushInstanced();
      });
    }
  }

  /** Applies pending instancing rebuilds (batched; safe to call any time). */
  flushInstanced(): void {
    if (this.dirtyInstanced.size === 0) return;
    const entries = Array.from(this.dirtyInstanced);
    this.dirtyInstanced.clear();
    for (const entry of entries) this.rebuildInstanced(entry);
  }

  instancedInfo(): InstancedInfo {
    let items = 0;
    let meshes = 0;
    for (const state of this.instanced.values()) {
      items += state.slotToId.length;
      meshes += state.meshes.length;
    }
    return {
      activeEntries: this.instanced.size,
      instancedItems: items,
      instancedMeshes: meshes,
      threshold: INSTANCED_THRESHOLD,
    };
  }

  private disposeInstancedMeshes(state: InstancedEntryState): void {
    for (const mesh of state.meshes) {
      this.scene.remove(mesh);
      // Disposes only the instance buffers; geometry/material belong to the template.
      mesh.dispose();
    }
    state.meshes = [];
  }

  private rebuildInstanced(entryName: string): void {
    const ids: string[] = [];
    for (const [id, group] of this.items) {
      if (group.userData.entryName === entryName) ids.push(id);
    }
    const tpl = this.templates.get(entryName);
    const existing = this.instanced.get(entryName);
    const shouldInstance = Boolean(
      tpl &&
        !tpl.disposed &&
        !tpl.hasMaterialArray &&
        tpl.primitives.length > 0 &&
        (existing ? ids.length >= INSTANCED_RELEASE : ids.length >= INSTANCED_THRESHOLD),
    );

    if (!shouldInstance) {
      if (existing) {
        this.disposeInstancedMeshes(existing);
        this.instanced.delete(entryName);
        // Restore per-instance clones (shared geometry/materials, no re-parse).
        if (tpl && !tpl.disposed) {
          for (const id of ids) {
            const group = this.items.get(id);
            if (group && group.children.length === 0) group.add(tpl.root.clone(true));
          }
        }
        this.requestRender();
      }
      return;
    }
    if (!tpl) return;

    let state = existing;
    if (!state || state.capacity < ids.length) {
      let capacity = Math.max(INSTANCED_THRESHOLD, state?.capacity ?? 0);
      while (capacity < ids.length) capacity *= 2;
      if (state) this.disposeInstancedMeshes(state);
      const meshes = tpl.primitives.map((prim) => {
        const mesh = new THREE.InstancedMesh(prim.geometry, prim.material, capacity);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        // Instances span the scene; per-mesh frustum culling would need a
        // scene-wide bound and saves one draw call at best.
        mesh.frustumCulled = false;
        mesh.userData.instancedEntry = entryName;
        this.scene.add(mesh);
        return mesh;
      });
      state = { meshes, capacity, slotToId: [] };
      this.instanced.set(entryName, state);
    }

    state.slotToId = ids;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const tmp = new THREE.Matrix4();
    for (const [primIndex, prim] of tpl.primitives.entries()) {
      const mesh = state.meshes[primIndex];
      mesh.count = ids.length;
      for (let slot = 0; slot < ids.length; slot += 1) {
        const group = this.items.get(ids[slot]);
        if (!group || !group.visible) {
          mesh.setMatrixAt(slot, zero);
          continue;
        }
        group.updateMatrixWorld(true);
        tmp.multiplyMatrices(group.matrixWorld, prim.localMatrix);
        mesh.setMatrixAt(slot, tmp);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    // Instanced items carry no clone children.
    for (const id of ids) {
      const group = this.items.get(id);
      if (group && group.children.length > 0) group.clear();
    }
    this.requestRender();
  }

  /** Updates one instanced item's matrices in place (gizmo drag live path). */
  private updateInstancedItem(id: string): void {
    const group = this.items.get(id);
    if (!group) return;
    const entry = group.userData.entryName as string;
    const state = this.instanced.get(entry);
    const tpl = this.templates.get(entry);
    if (!state || !tpl) return;
    const slot = state.slotToId.indexOf(id);
    if (slot < 0) {
      this.markInstancedDirty(entry);
      return;
    }
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const tmp = new THREE.Matrix4();
    group.updateMatrixWorld(true);
    for (const [primIndex, prim] of tpl.primitives.entries()) {
      const mesh = state.meshes[primIndex];
      if (!mesh) continue;
      if (group.visible) {
        tmp.multiplyMatrices(group.matrixWorld, prim.localMatrix);
        mesh.setMatrixAt(slot, tmp);
      } else {
        mesh.setMatrixAt(slot, zero);
      }
      mesh.instanceMatrix.needsUpdate = true;
      // The moved slot can leave the cached bounds; null forces a recompute
      // on next raycast instead of picking against a stale sphere.
      mesh.boundingSphere = null;
    }
  }

  private applyItemTransform(group: THREE.Group, item: SceneItem): void {
    const t = gtaTransformToThree(
      [item.x, item.y, item.z],
      [item.rx, item.ry, item.rz],
      [item.sx, item.sy, item.sz],
    );
    group.position.set(t.position[0], t.position[1], t.position[2]);
    group.quaternion.set(t.quaternion[0], t.quaternion[1], t.quaternion[2], t.quaternion[3]);
    group.scale.set(t.scale[0], t.scale[1], t.scale[2]);
    group.updateMatrixWorld(true);
  }

  /** Reads an instance's current Three transform back into GTA/SA-MP values. */
  readItemTransform(id: string): TransformValues | null {
    const group = this.items.get(id);
    if (!group) return null;
    const g = threeToGtaTransform(
      [group.position.x, group.position.y, group.position.z],
      [group.quaternion.x, group.quaternion.y, group.quaternion.z, group.quaternion.w],
      [group.scale.x, group.scale.y, group.scale.z],
    );
    return {
      x: round6(g.position[0]),
      y: round6(g.position[1]),
      z: round6(g.position[2]),
      rx: round6(g.rotation[0]),
      ry: round6(g.rotation[1]),
      rz: round6(g.rotation[2]),
      sx: round6(g.scale[0]),
      sy: round6(g.scale[1]),
      sz: round6(g.scale[2]),
    };
  }

  addItem(item: SceneItem): void {
    if (this.items.has(item.instanceId)) {
      this.syncItem(item);
      return;
    }
    const group = new THREE.Group();
    group.name = item.instanceName;
    group.userData.instanceId = item.instanceId;
    group.userData.entryName = item.entryName;
    group.userData.template = null;
    this.scene.add(group);
    this.items.set(item.instanceId, group);
    this.entryCounts.set(item.entryName, (this.entryCounts.get(item.entryName) ?? 0) + 1);
    this.applyItemTransform(group, item);
    group.visible = item.visible;
    this.attachTemplate(group, item);
    this.markInstancedDirty(item.entryName);
    this.requestRender();
  }

  /** Instance = template.clone(true): geometry and materials stay shared. */
  private attachTemplate(group: THREE.Group, item: SceneItem): void {
    const cached = this.templates.get(item.entryName);
    if (cached && !cached.disposed) {
      const willInstance =
        this.instanced.has(item.entryName) ||
        (this.entryCounts.get(item.entryName) ?? 0) >= INSTANCED_THRESHOLD;
      if (!willInstance) group.add(cached.root.clone(true));
      group.userData.template = cached;
      cached.refs += 1;
      if (willInstance) this.markInstancedDirty(item.entryName);
      return;
    }
    void this.ensureTemplate(item.entryName).then((loaded) => {
      if (!loaded || loaded.disposed) return;
      const current = this.items.get(item.instanceId);
      if (current !== group || group.userData.template) return;
      const willInstance =
        this.instanced.has(item.entryName) ||
        (this.entryCounts.get(item.entryName) ?? 0) >= INSTANCED_THRESHOLD;
      if (!willInstance) group.add(loaded.root.clone(true));
      group.userData.template = loaded;
      loaded.refs += 1;
      this.markInstancedDirty(item.entryName);
      this.requestRender();
    });
  }

  removeItem(id: string): void {
    const group = this.items.get(id);
    if (!group) return;
    const tpl = group.userData.template as Template | null;
    if (tpl) {
      tpl.refs = Math.max(0, tpl.refs - 1);
    }
    const entry = group.userData.entryName as string;
    this.scene.remove(group);
    this.items.delete(id);
    this.entryCounts.set(entry, Math.max(0, (this.entryCounts.get(entry) ?? 1) - 1));
    this.markInstancedDirty(entry);
    if (this.selection.includes(id)) {
      this.selection = this.selection.filter((s) => s !== id);
    }
    this.requestRender();
  }

  syncItem(item: SceneItem): void {
    const group = this.items.get(item.instanceId);
    if (!group) {
      this.addItem(item);
      return;
    }
    if (group.userData.entryName !== item.entryName) {
      this.removeItem(item.instanceId);
      this.addItem(item);
      return;
    }
    group.name = item.instanceName;
    this.applyItemTransform(group, item);
    group.visible = item.visible;
    this.markInstancedDirty(item.entryName);
    this.requestRender();
  }

  /**
   * Syncs ONE item after a small history change (P6-5 partial sync): like
   * syncItem, but an already-instanced item updates its slot in place
   * instead of dirtying the whole entry for a full rebuild. Falls back to
   * the dirty/rebuild path when the item has no slot yet. Not for bulk
   * loops (slot lookup is linear) — full syncs keep using syncItem.
   */
  updateItemVisual(item: SceneItem): void {
    const group = this.items.get(item.instanceId);
    if (!group || group.userData.entryName !== item.entryName) {
      this.syncItem(item);
      return;
    }
    group.name = item.instanceName;
    this.applyItemTransform(group, item);
    group.visible = item.visible;
    if (this.instanced.has(item.entryName)) {
      this.updateInstancedItem(item.instanceId);
    }
    this.requestRender();
  }

  itemCount(): number {
    return this.items.size;
  }

  templateCount(): number {
    return this.templates.size;
  }

  hasVisual(id: string): boolean {
    return this.items.has(id);
  }

  itemIds(): string[] {
    return Array.from(this.items.keys());
  }

  /** Model stats for an entry once its template is loaded (null = not loaded). */
  templateStats(entryName: string): TemplateStats | null {
    return this.templates.get(entryName)?.stats ?? null;
  }

  // ------------------------------------------------------------- gizmo drag

  private beginDrag(): void {
    const ids = this.selection.filter((id) => this.items.has(id));
    if (ids.length === 0) return;
    this.dragIds = ids;
    this.dragBefore = new Map();
    this.dragStart = [];
    for (const id of ids) {
      const group = this.items.get(id);
      if (!group) continue;
      const before = this.readItemTransform(id);
      if (before) this.dragBefore.set(id, before);
      group.updateMatrixWorld(true);
      this.dragStart.push({ id, matrix: group.matrix.clone() });
    }
    this.anchorStart.pos.copy(this.anchor.position);
    this.anchorStart.quat.copy(this.anchor.quaternion);
    this.anchorStart.scale.copy(this.anchor.scale);
    this.events.onTransformStart(ids);
  }

  /**
   * Applies the anchor delta to every selected item. Using one delta matrix
   * keeps multi-selection (translate/rotate/scale around the centroid) exact.
   */
  private applyDrag(): void {
    if (this.dragStart.length === 0) return;
    const now = new THREE.Matrix4().compose(
      this.anchor.position,
      this.anchor.quaternion,
      this.anchor.scale,
    );
    const start = new THREE.Matrix4().compose(
      this.anchorStart.pos,
      this.anchorStart.quat,
      this.anchorStart.scale,
    );
    const delta = now.multiply(start.invert());
    for (const entry of this.dragStart) {
      const group = this.items.get(entry.id);
      if (!group) continue;
      const m = delta.clone().multiply(entry.matrix);
      m.decompose(this.tmpVec, this.tmpQuat, this.tmpScale);
      this.tmpScale.set(
        clampScale(this.tmpScale.x),
        clampScale(this.tmpScale.y),
        clampScale(this.tmpScale.z),
      );
      group.position.copy(this.tmpVec);
      group.quaternion.copy(this.tmpQuat);
      group.scale.copy(this.tmpScale);
      group.updateMatrixWorld(true);
      this.updateInstancedItem(entry.id);
    }
    this.events.onTransformLive(this.dragIds);
    this.requestRender();
  }

  private endDrag(): void {
    const ids = this.dragIds;
    const before = this.dragBefore;
    this.dragIds = [];
    this.dragBefore = null;
    this.dragStart = [];
    if (ids.length === 0 || !before) return;
    const mode = this.transform.mode;
    const verb = mode === "rotate" ? "Rotate" : mode === "scale" ? "Scale" : "Move";
    const name = ids.length === 1 ? (this.items.get(ids[0])?.userData.instanceName as string | undefined) : undefined;
    const label = name ? `${verb} ${name}` : `${verb} ${ids.length} objek`;
    this.events.onTransformCommit(ids, label, before);
  }

  // ---------------------------------------------------------------- camera

  private selectionBox(): THREE.Box3 {
    const box = new THREE.Box3();
    const ids = this.selection.length > 0 ? this.selection : Array.from(this.items.keys());
    for (const id of ids) {
      const group = this.items.get(id);
      if (!group || !group.visible) continue;
      box.union(this.itemBox(group));
    }
    return box;
  }

  private fitToBox(box: THREE.Box3, direction: THREE.Vector3): void {
    if (box.isEmpty()) return;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    const radius = Math.max(size.length() * 0.5, 0.5);
    const fov = (this.camera.fov * Math.PI) / 180;
    const distance = (radius / Math.tan(fov / 2)) * 1.35;
    const dir = direction.clone().normalize();
    this.orbit.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, distance);
    this.camera.near = Math.max(distance * 0.001, 0.05);
    this.camera.far = Math.max(distance * 200, 5000);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(center);
    this.orbit.update();
    this.requestRender();
  }

  /** Frames the selection, or every object when nothing is selected. */
  frameSelection(): void {
    const box = this.selectionBox();
    if (box.isEmpty()) {
      this.orbit.target.set(0, 0, 0);
      this.camera.position.set(26, 20, 30);
      this.camera.lookAt(0, 0, 0);
      this.orbit.update();
      this.requestRender();
      return;
    }
    this.fitToBox(box, new THREE.Vector3(1, 0.8, 1));
  }

  /** Orbit target in GTA coordinates — used as the default spawn point. */
  viewTargetGta(): [number, number, number] {
    const t = this.orbit.target;
    const g = threeToGtaPosition([t.x, t.y, t.z]);
    return [round6(g[0]), round6(g[1]), round6(g[2])];
  }

  /**
   * Screen-space probe for automated checks.
   *
   * Legacy form `gizmoProbe("x", 45)` returns the gizmo centre and a point
   * 45 px along the world axis (press there to grab the translate handle).
   * Spec form covers translate/rotate/scale X/Y/Z plus uniform scale in the
   * active space (scale is always local in TransformControls): pressX/pressY
   * sits on the real handle (axis arrow/box at 0.5 gizmo units, rotate ring
   * radius 0.5, uniform centre box), dragX/dragY is the mouse target that
   * moves/rotates/scales along that axis. Axes are Three.js axes; mapping to
   * GTA: Three X = GTA X, Three Y = GTA Z, Three Z = -GTA Y.
   */
  gizmoProbe(axis: "x" | "y" | "z", pixels?: number): GizmoProbeResult | null;
  gizmoProbe(spec: GizmoProbeSpec): GizmoProbeResult | null;
  gizmoProbe(
    axisOrSpec: "x" | "y" | "z" | GizmoProbeSpec,
    legacyPixels = 45,
  ): GizmoProbeResult | null {
    if (this.selection.length === 0) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const legacy = typeof axisOrSpec === "string";
    const spec: GizmoProbeSpec = legacy
      ? { mode: "translate", axis: axisOrSpec, pixels: legacyPixels }
      : axisOrSpec;
    const mode = spec.mode;
    const axis = spec.axis;
    const pixels = spec.pixels ?? (mode === "translate" ? 56 : 60);
    const angleDeg = spec.angleDeg ?? 35;
    // TransformControls orients scale handles to local rotation always.
    const space: TransformSpaceMode = legacy
      ? "world"
      : mode === "scale"
        ? "local"
        : this.getSpace();

    this.camera.updateMatrixWorld(true);
    this.anchor.updateMatrixWorld(true);
    const center = this.anchor.position.clone();
    const project = (world: THREE.Vector3): { x: number; y: number } => {
      const ndc = world.clone().project(this.camera);
      return {
        x: rect.left + (ndc.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-ndc.y * 0.5 + 0.5) * rect.height,
      };
    };
    const c = project(center);

    // World length of the 0.5-unit handle offset, mirroring TransformControls:
    // handle scale = distance * min(1.9*tan(fov/2), 7) * size / 4.
    const distance = center.distanceTo(this.camera.position);
    const factor = distance * Math.min(1.9 * Math.tan((Math.PI * this.camera.fov) / 360), 7);
    const handleRadius = 0.5 * ((factor * this.transform.size) / 4);

    const axisVec = new THREE.Vector3(
      axis === "x" ? 1 : 0,
      axis === "y" ? 1 : 0,
      axis === "z" ? 1 : 0,
    );
    if (space === "local" && axis !== "uniform") {
      axisVec.applyQuaternion(this.anchor.quaternion).normalize();
    }

    let press: { x: number; y: number };
    let drag: { x: number; y: number };

    if (axis === "uniform") {
      // Press slightly off-centre, still on the centre box: starting exactly
      // at the centre makes TransformControls' uniform scale explode
      // (near-zero start distance), as the Windows validation showed.
      press = { x: c.x + 3, y: c.y - 3 };
      drag = { x: c.x + pixels * 0.7, y: c.y - pixels * 0.7 };
    } else if (mode === "rotate") {
      // Radial direction in the ring plane, chosen for screen visibility.
      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      const candidates = [camRight, camUp].map((v) =>
        v.addScaledVector(axisVec, -v.dot(axisVec)),
      );
      // Smaller projected radial = tangent more parallel to the screen,
      // so the tangential drag actually rotates (rotate-z validation).
      candidates.sort((a, b) => a.lengthSq() - b.lengthSq());
      const radial = candidates[0].normalize();
      press = project(center.clone().addScaledVector(radial, handleRadius));
      const rotated = radial
        .clone()
        .applyAxisAngle(axisVec, (angleDeg * Math.PI) / 180);
      drag = project(center.clone().addScaledVector(rotated, handleRadius));
    } else {
      // Press on the picker shaft (spans 0..0.6 gizmo units), drag along the
      // axis' screen direction.
      press = project(center.clone().addScaledVector(axisVec, handleRadius * 0.84));
      const tip = project(center.clone().add(axisVec));
      const dx = tip.x - c.x;
      const dy = tip.y - c.y;
      const len = Math.hypot(dx, dy) || 1;
      drag = { x: press.x + (dx / len) * pixels, y: press.y + (dy / len) * pixels };
      if (legacy) {
        // Legacy contract: press point itself was the returned target.
        press = drag;
      }
    }

    return {
      cx: c.x,
      cy: c.y,
      pressX: press.x,
      pressY: press.y,
      dragX: drag.x,
      dragY: drag.y,
      tx: drag.x,
      ty: drag.y,
      mode,
      axis,
      space,
    };
  }

  setCameraPreset(preset: StudioCameraPreset): void {
    const dirs: Record<StudioCameraPreset, THREE.Vector3> = {
      front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1),
      left: new THREE.Vector3(-1, 0, 0),
      right: new THREE.Vector3(1, 0, 0),
      top: new THREE.Vector3(0, 1, 0.001),
      bottom: new THREE.Vector3(0, -1, 0.001),
      iso: new THREE.Vector3(1, 0.8, 1),
    };
    const box = this.selectionBox();
    if (box.isEmpty()) return;
    this.fitToBox(box, dirs[preset]);
  }

  // ----------------------------------------------------------------- stats

  rendererInfo(): {
    geometries: number;
    textures: number;
    calls: number;
    triangles: number;
    lines: number;
  } {
    this.flushInstanced();
    const info = this.renderer.info;
    return {
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      calls: info.render.calls,
      triangles: info.render.triangles,
      lines: info.render.lines,
    };
  }

  /**
   * Renders `frames` consecutive animation frames and reports the average frame
   * interval (vsync-bound), the worst interval and the pure render CPU cost.
   */
  measureFps(frames = 60): Promise<{ fps: number; frameMs: number; worstMs: number; renderMs: number }> {
    this.flushInstanced();
    return new Promise((resolve) => {
      const intervals: number[] = [];
      let renderTotal = 0;
      let count = 0;
      let last = performance.now();
      const tick = () => {
        if (this.disposed) {
          resolve({ fps: 0, frameMs: 0, worstMs: 0, renderMs: 0 });
          return;
        }
        const now = performance.now();
        intervals.push(now - last);
        last = now;
        const t0 = performance.now();
        this.orbit.update();
        this.renderer.render(this.scene, this.camera);
        renderTotal += performance.now() - t0;
        count += 1;
        if (count >= frames) {
          const sum = intervals.reduce((a, b) => a + b, 0);
          const avg = intervals.length > 0 ? sum / intervals.length : 0;
          resolve({
            fps: avg > 0 ? 1000 / avg : 0,
            frameMs: avg,
            worstMs: intervals.length > 0 ? Math.max(...intervals) : 0,
            renderMs: count > 0 ? renderTotal / count : 0,
          });
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  // --------------------------------------------------------------- disposal

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafHandle) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
    }
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.removeEventListener("pointerup", this.onPointerUp);
    this.clearHelpers();
    this.transform.detach();
    this.scene.remove(this.transform.getHelper());
    this.transform.dispose();
    for (const state of this.instanced.values()) {
      this.disposeInstancedMeshes(state);
    }
    this.instanced.clear();
    this.dirtyInstanced.clear();
    for (const tpl of this.templates.values()) {
      this.disposeTemplate(tpl);
    }
    this.templates.clear();
    this.items.clear();
    this.entryCounts.clear();
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.axes.geometry.dispose();
    (this.axes.material as THREE.Material).dispose();
    this.orbit.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
