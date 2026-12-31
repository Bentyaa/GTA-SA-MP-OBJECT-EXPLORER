// Three.js 3D viewer for the Explorer.
//
// All assets are local: the GLB bytes come from Tauri IPC (read_glb_bytes) and
// textures are embedded in the GLB. Nothing is fetched from the network.
//
// Rendering is on-demand: frames are only drawn when something changed
// (controls, resize, mode switch, new model), so an idle viewer costs no GPU.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { CollisionModelOut, CollisionPayload } from "../lib/types";
import {
  describeCollisionElement,
  measureCollision,
  type CollisionElementInfo,
  type CollisionMeasurement,
  type CollisionSelection,
} from "./collision-inspect";

export type { CollisionElementInfo, CollisionMeasurement, CollisionSelection };

export type DisplayMode = "textured" | "solid" | "wireframe" | "material" | "bbox";
export type LightingPreset = "studio" | "outdoor" | "dim" | "flat";
export type BackgroundPreset = "obsidian" | "void" | "slate" | "graphite";
export type CameraPreset = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";

export interface ModelStats {
  key: string;
  meshes: number;
  triangles: number;
  vertices: number;
  materials: number;
  textures: number;
  size: [number, number, number];
  center: [number, number, number];
  loadMs: number;
}

interface CachedModel {
  root: THREE.Group;
  stats: ModelStats;
  /** Original materials per mesh, used to make display modes reversible. */
  originals: Map<THREE.Mesh, THREE.Material | THREE.Material[]>;
}

// ------------------------------------------------------- Phase 5 collision

export interface CollisionOptions {
  visible: boolean;
  wireframe: boolean;
  solid: boolean;
  bounds: boolean;
  hideModel: boolean;
  shadow: boolean;
  /** P11-4: sphere/box helpers as their own layer. */
  primitives: boolean;
  /** P11-4: face-group bounding boxes. */
  faceGroups: boolean;
}

export const DEFAULT_COLLISION_OPTIONS: CollisionOptions = {
  visible: true,
  solid: true,
  wireframe: true,
  bounds: false,
  hideModel: false,
  shadow: false,
  primitives: true,
  faceGroups: false,
};

export interface CollisionInfo {
  hasPayload: boolean;
  entryName: string | null;
  /** Models in the payload and how the displayed one was chosen. */
  payloadModels: number;
  supportedModels: number;
  unsupportedModels: number;
  modelIndex: number;
  modelName: string | null;
  modelMagic: string | null;
  modelId: number | null;
  bodyStatus: string | null;
  bodySupported: boolean;
  matchedByName: boolean;
  spheres: number;
  spheresDrawn: number;
  spheresTruncated: boolean;
  boxes: number;
  boxesDrawn: number;
  boxesTruncated: boolean;
  vertices: number;
  faces: number;
  faceGroups: number;
  shadowFaces: number;
  materialMin: number | null;
  materialMax: number | null;
  /** False when no body was decoded (COL4/malformed): bounds never drawn. */
  boundsAvailable: boolean;
  modelHidden: boolean;
  options: CollisionOptions;
  /** Live scene objects per layer (0 when the layer has no geometry). */
  objects: { solid: number; wireframe: number; shadow: number; primitives: number; bounds: number; faceGroups: number };
  /** P11-4 measurement readout (null without a model). */
  measurement: CollisionMeasurement | null;
  /** P11-4 selected element inspector info (null = none). */
  selected: CollisionElementInfo | null;
}

/** Cap on per-primitive helpers so a 30k-box archive cannot flood the scene. */
const MAX_PRIMITIVE_HELPERS = 512;

const BACKGROUNDS: Record<BackgroundPreset, number> = {
  obsidian: 0x07080c,
  void: 0x000000,
  slate: 0x111826,
  graphite: 0x1a1d24,
};

export class Viewer3D {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private axes: THREE.AxesHelper;
  private bboxHelper: THREE.Box3Helper | null = null;
  private lights: { ambient: THREE.AmbientLight; key: THREE.DirectionalLight; fill: THREE.DirectionalLight; hemi: THREE.HemisphereLight };
  private currentRoot: THREE.Group | null = null;
  private collisionRoot = new THREE.Group();
  private collisionSolid: THREE.Mesh | null = null;
  private collisionWire: THREE.LineSegments | null = null;
  private collisionShadow: THREE.Mesh | null = null;
  private collisionPrimitives = new THREE.Group();
  private collisionBounds = new THREE.Group();
  private collisionFaceGroups = new THREE.Group();
  private collisionHighlight: THREE.Object3D | null = null;
  private collisionSelection: CollisionSelection | null = null;
  onCollisionSelect: ((info: CollisionElementInfo | null) => void) | null = null;
  private collisionPayloadData: CollisionPayload | null = null;
  private collisionModel: CollisionModelOut | null = null;
  private collisionModelIndex = -1;
  private collisionMatchedByName = false;
  private collisionSpheresDrawn = 0;
  private collisionBoxesDrawn = 0;
  private collisionOptions: CollisionOptions = { ...DEFAULT_COLLISION_OPTIONS };
  private cache = new Map<string, CachedModel>();
  private displayMode: DisplayMode = "textured";
  private r3fIdle = true;
  private rafHandle = 0;
  private resolveResize: ResizeObserver;
  private disposed = false;
  private lastSize: [number, number] = [0, 0];
  private downAt: [number, number] | null = null;
  private onPointerDown = (e: PointerEvent): void => {
    this.downAt = [e.clientX, e.clientY];
  };
  private onPointerUp = (e: PointerEvent): void => {
    if (!this.downAt) return;
    const moved = Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]);
    this.downAt = null;
    if (moved <= 4 && this.collisionOptions.visible) {
      this.pickCollision(e.clientX, e.clientY);
    }
  };
  private fitBox = new THREE.Box3();

  cacheLimit = 3;
  autoFit = true;

  constructor(container: HTMLElement) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(BACKGROUNDS.obsidian);

    const w = Math.max(container.clientWidth, 320);
    const h = Math.max(container.clientHeight, 240);
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.01, 5000);
    this.camera.position.set(4, 3, 6);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.9;
    this.controls.zoomSpeed = 1.0;
    this.controls.panSpeed = 0.9;
    this.controls.minDistance = 0.05;
    this.controls.maxDistance = 4000;
    this.controls.target.set(0, 0, 0);
    this.controls.addEventListener("change", () => this.requestRender());
    // P11-4: click (not drag) picks a collision element.
    this.renderer.domElement.addEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.addEventListener("pointerup", this.onPointerUp);

    // Lights
    this.lights = {
      ambient: new THREE.AmbientLight(0xffffff, 0.55),
      key: new THREE.DirectionalLight(0xffffff, 1.9),
      fill: new THREE.DirectionalLight(0x88aaff, 0.35),
      hemi: new THREE.HemisphereLight(0xbfd4ff, 0x20242e, 0.55),
    };
    this.lights.key.position.set(6, 12, 8);
    this.lights.key.castShadow = true;
    this.lights.key.shadow.mapSize.set(1024, 1024);
    this.lights.key.shadow.camera.near = 0.5;
    this.lights.key.shadow.camera.far = 200;
    this.lights.key.shadow.camera.left = -25;
    this.lights.key.shadow.camera.right = 25;
    this.lights.key.shadow.camera.top = 25;
    this.lights.key.shadow.camera.bottom = -25;
    this.lights.fill.position.set(-6, 4, -8);
    this.scene.add(this.lights.ambient, this.lights.key, this.lights.fill, this.lights.hemi);

    this.setLighting("studio");

    // Helpers — grid/axes seluas Mapping Studio: bidang shader
    // endless step 1, fade 132..240 (GRID_FADE_END_MIN studio,
    // fadeStart 0.55x), axes 4.
    this.grid = createViewerGrid();
    this.scene.add(this.grid);

    this.axes = new THREE.AxesHelper(4);
    this.scene.add(this.axes);

    this.collisionRoot.name = "collisionRoot";
    this.collisionRoot.add(this.collisionPrimitives, this.collisionBounds, this.collisionFaceGroups);
    this.scene.add(this.collisionRoot);

    this.resolveResize = new ResizeObserver(() => this.resize());
    this.resolveResize.observe(container);

    this.requestRender();
  }

  // ------------------------------------------------------------ render loop

  private requestRender(): void {
    if (this.disposed || !this.r3fIdle) {
      return;
    }
    this.r3fIdle = false;
    this.rafHandle = requestAnimationFrame(() => {
      this.r3fIdle = true;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  /** Pauses rendering entirely (used when leaving the viewer). */
  pause(): void {
    if (this.rafHandle) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
    }
    this.r3fIdle = true;
  }

  /** Re-enables rendering after pause(). */
  resume(): void {
    this.requestRender();
  }

  resize(): void {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    if (w === this.lastSize[0] && h === this.lastSize[1]) return;
    this.lastSize = [w, h];
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.requestRender();
  }

  // ------------------------------------------------------------- lighting

  setLighting(preset: LightingPreset): void {
    const shadow = preset !== "flat";
    this.renderer.shadowMap.enabled = shadow;
    this.lights.key.castShadow = shadow;

    switch (preset) {
      case "studio":
        this.lights.ambient.intensity = 0.55;
        this.lights.key.intensity = 1.9;
        this.lights.fill.intensity = 0.35;
        this.lights.hemi.intensity = 0.55;
        break;
      case "outdoor":
        this.lights.ambient.intensity = 0.3;
        this.lights.key.intensity = 2.6;
        this.lights.fill.intensity = 0.2;
        this.lights.hemi.intensity = 1.0;
        break;
      case "dim":
        this.lights.ambient.intensity = 0.18;
        this.lights.key.intensity = 1.1;
        this.lights.fill.intensity = 0.18;
        this.lights.hemi.intensity = 0.2;
        break;
      case "flat":
        this.lights.ambient.intensity = 0.95;
        this.lights.key.intensity = 0.8;
        this.lights.fill.intensity = 0.25;
        this.lights.hemi.intensity = 0.3;
        break;
    }
    this.requestRender();
  }

  setBackground(preset: BackgroundPreset): void {
    this.scene.background = new THREE.Color(BACKGROUNDS[preset]);
    this.requestRender();
  }

  setGridVisible(visible: boolean): void {
    this.grid.visible = visible;
    this.requestRender();
  }

  setAxesVisible(visible: boolean): void {
    this.axes.visible = visible;
    this.requestRender();
  }

  // ----------------------------------------------------------- display mode

  getDisplayMode(): DisplayMode {
    return this.displayMode;
  }

  setDisplayMode(mode: DisplayMode): void {
    this.displayMode = mode;
    const root = this.currentRoot;
    if (root) {
      this.applyDisplayMode(root);
    }
    if (this.bboxHelper) {
      this.bboxHelper.visible = mode === "bbox" && !this.collisionOptions.hideModel;
    }
    this.requestRender();
  }

  private applyDisplayMode(root: THREE.Group): void {
    const cached = Array.from(this.cache.values()).find((c) => c.root === root);
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) {
        return;
      }
      const originals = cached?.originals.get(obj);
      // Restore originals first so modes are always reversible.
      if (originals) {
        obj.material = originals;
      }

      if (this.displayMode === "bbox") {
        obj.visible = false;
        return;
      }
      obj.visible = true;

      if (this.displayMode === "textured") {
        return; // real GLB materials untouched
      }

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const first = mats[0];
      let color = 0x9aa8c0;
      let opacity = 1;

      if (first instanceof THREE.MeshStandardMaterial) {
        color = first.color.getHex();
        opacity = first.opacity;
      }

      if (this.displayMode === "solid") {
        obj.material = new THREE.MeshStandardMaterial({
          color: 0xc7d1e0,
          roughness: 0.75,
          metalness: 0.05,
        });
      } else if (this.displayMode === "wireframe") {
        const wire = new THREE.MeshBasicMaterial({
          color: 0x35e0d6,
          wireframe: true,
        });
        obj.material = wire;
      } else if (this.displayMode === "material") {
        // Untextured PBR preview: keeps the material's color/roughness/metalness
        // so the effect of the material is visible without its bitmap.
        const base = Array.isArray(obj.material) ? obj.material[0] : obj.material;
        const src = base instanceof THREE.MeshStandardMaterial ? base : null;
        obj.material = new THREE.MeshStandardMaterial({
          color,
          roughness: src?.roughness ?? 0.6,
          metalness: src?.metalness ?? 0.1,
          transparent: src?.transparent ?? false,
          opacity,
          side: THREE.DoubleSide,
        });
      }
    });
  }

  // ------------------------------------------------------------ load / cache

  async load(key: string, buffer: ArrayBuffer): Promise<ModelStats> {
    const cached = this.cache.get(key);
    if (cached) {
      // Refresh LRU position.
      this.cache.delete(key);
      this.cache.set(key, cached);
      this.attach(cached);
      return cached.stats;
    }

    const started = performance.now();
    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        buffer,
        "",
        (gltfScene) => resolve(gltfScene),
        (err) => reject(err instanceof Error ? err : new Error(String(err))),
      );
    });

    const root = gltf.scene;
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.geometry) {
          obj.geometry.computeBoundingBox();
        }
      }
    });

    const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        originals.set(obj, obj.material);
      }
    });

    const box = new THREE.Box3().setFromObject(root);
    const sizeVec = new THREE.Vector3();
    const centerVec = new THREE.Vector3();
    box.getSize(sizeVec);
    box.getCenter(centerVec);

    let meshes = 0;
    let triangles = 0;
    let vertices = 0;
    const materialSet = new Set<THREE.Material>();
    const textureSet = new Set<THREE.Texture>();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        meshes += 1;
        const g = obj.geometry as THREE.BufferGeometry;
        const pos = g.getAttribute("position");
        if (pos) {
          vertices += pos.count;
        }
        if (g.index) {
          triangles += g.index.count / 3;
        } else if (pos) {
          triangles += pos.count / 3;
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          materialSet.add(m);
          const std = m as THREE.MeshStandardMaterial;
          for (const t of [std.map, std.normalMap, std.emissiveMap, std.roughnessMap]) {
            if (t) textureSet.add(t);
          }
        }
      }
    });

    const stats: ModelStats = {
      key,
      meshes,
      triangles: Math.round(triangles),
      vertices,
      materials: materialSet.size,
      textures: textureSet.size,
      size: [sizeVec.x, sizeVec.y, sizeVec.z],
      center: [centerVec.x, centerVec.y, centerVec.z],
      loadMs: Math.round(performance.now() - started),
    };

    const entry: CachedModel = { root, stats, originals };
    this.cache.set(key, entry);
    this.evict();
    this.attach(entry);
    return stats;
  }

  private attach(entry: CachedModel): void {
    if (this.currentRoot && this.currentRoot !== entry.root) {
      this.scene.remove(this.currentRoot);
    }
    this.currentRoot = entry.root;
    this.scene.add(entry.root);

    // Bounding box helper for the active model.
    if (this.bboxHelper) {
      this.scene.remove(this.bboxHelper);
      this.bboxHelper.geometry.dispose();
      (this.bboxHelper.material as THREE.Material).dispose();
      this.bboxHelper = null;
    }
    const box = new THREE.Box3().setFromObject(entry.root);
    if (!box.isEmpty()) {
      this.bboxHelper = new THREE.Box3Helper(box, new THREE.Color(0x8d7dff));
      this.bboxHelper.visible =
        this.displayMode === "bbox" && !this.collisionOptions.hideModel;
      this.scene.add(this.bboxHelper);
    }

    this.applyDisplayMode(entry.root);
    entry.root.visible = !this.collisionOptions.hideModel;
    if (this.autoFit) {
      this.fitCamera();
    }
    this.requestRender();
  }

  private evict(): void {
    const limit = Math.max(1, this.cacheLimit);
    while (this.cache.size > limit) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) {
        break;
      }
      const entry = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (entry) {
        if (entry.root === this.currentRoot) {
          this.scene.remove(entry.root);
          this.currentRoot = null;
        }
        this.disposeGroup(entry.root);
      }
    }
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const std = m as THREE.MeshStandardMaterial;
          for (const key of ["map", "normalMap", "emissiveMap", "roughnessMap", "metalnessMap"] as const) {
            const tex = std[key];
            if (tex) {
              tex.dispose();
            }
          }
          m.dispose();
        }
      }
    });
  }

  clearCache(): void {
    for (const entry of this.cache.values()) {
      if (entry.root === this.currentRoot) {
        this.scene.remove(entry.root);
        this.currentRoot = null;
      }
      this.disposeGroup(entry.root);
    }
    this.cache.clear();
    this.requestRender();
  }

  cacheSize(): number {
    return this.cache.size;
  }

  clearCurrent(): void {
    this.setCollision(null);
    if (this.currentRoot) {
      this.scene.remove(this.currentRoot);
      this.currentRoot = null;
    }
    if (this.bboxHelper) {
      this.scene.remove(this.bboxHelper);
      this.bboxHelper.geometry.dispose();
      (this.bboxHelper.material as THREE.Material).dispose();
      this.bboxHelper = null;
    }
    this.requestRender();
  }

  // ------------------------------------------------------------- camera

  fitCamera(): void {
    const root = this.currentRoot;
    if (!root) {
      return;
    }
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) {
      return;
    }
    this.fitBox.copy(box);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const diagonal = size.length();
    const radius = Math.max(diagonal * 0.5, 0.001);
    const fov = (this.camera.fov * Math.PI) / 180;
    const distance = (radius / Math.tan(fov / 2)) * 1.25;

    this.camera.near = Math.max(diagonal * 0.0005, 0.001);
    this.camera.far = Math.max(diagonal * 200, 100);
    this.camera.updateProjectionMatrix();

    this.controls.target.copy(center);
    const dir = new THREE.Vector3(0.65, 0.5, 0.85).normalize();
    this.camera.position.copy(center).addScaledVector(dir, distance);
    this.camera.lookAt(center);
    this.controls.update();
    this.requestRender();
  }

  setCameraPreset(preset: CameraPreset): void {
    const root = this.currentRoot;
    if (!root) {
      return;
    }
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) {
      return;
    }
    const center = new THREE.Vector3();
    box.getCenter(center);
    const size = new THREE.Vector3();
    box.getSize(size);
    const radius = Math.max(size.length() * 0.5, 0.001);
    const fov = (this.camera.fov * Math.PI) / 180;
    const distance = (radius / Math.tan(fov / 2)) * 1.15;

    const dirs: Record<CameraPreset, THREE.Vector3> = {
      front: new THREE.Vector3(0, 0, 1),
      back: new THREE.Vector3(0, 0, -1),
      left: new THREE.Vector3(-1, 0, 0),
      right: new THREE.Vector3(1, 0, 0),
      top: new THREE.Vector3(0, 1, 0.0001),
      bottom: new THREE.Vector3(0, -1, 0.0001),
      iso: new THREE.Vector3(1, 0.8, 1).normalize(),
    };
    const dir = dirs[preset].clone().normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, distance);
    this.camera.lookAt(center);
    this.controls.update();
    this.requestRender();
  }

  // ------------------------------------------------------------- info

  rendererInfo(): { geometries: number; textures: number; calls: number; triangles: number } {
    const info = this.renderer.info;
    return {
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      calls: info.render.calls,
      triangles: info.render.triangles,
    };
  }

  canvasSize(): [number, number] {
    return [this.renderer.domElement.width, this.renderer.domElement.height];
  }

  // ------------------------------------------------- Phase 5 collision overlay
  //
  // Every COL position is GTA Z-up and is converted (x, y, z) -> (x, z, -y),
  // the same mapping the GLB pipeline uses, so the overlay lines up with the
  // rendered model. Only data from the payload is drawn; a malformed or
  // unsupported model produces no geometry at all.

  /**
   * Shows one model from a collision payload: the one whose name matches
   * `modelName` (case-insensitive, extension ignored), else the first
   * supported model, else the first model. `null` clears the overlay.
   */
  setCollision(payload: CollisionPayload | null, modelName?: string | null): CollisionInfo {
    this.clearCollisionGeometry();
    this.collisionPayloadData = payload;
    this.collisionModel = null;
    this.collisionModelIndex = -1;
    this.collisionMatchedByName = false;

    if (payload && payload.models.length > 0) {
      const wanted = modelName ? stripExtension(modelName).toLowerCase() : null;
      let index = wanted
        ? payload.models.findIndex((m) => stripExtension(m.name).toLowerCase() === wanted)
        : -1;
      this.collisionMatchedByName = index >= 0;
      if (index < 0) {
        index = payload.models.findIndex((m) => m.bodySupported);
      }
      if (index < 0) {
        index = 0;
      }
      this.collisionModelIndex = index;
      this.collisionModel = payload.models[index];
      this.buildCollisionGeometry(this.collisionModel);
    }
    this.applyCollisionOptions();
    this.requestRender();
    return this.collisionInfo();
  }

  setCollisionOptions(options: Partial<CollisionOptions>): CollisionInfo {
    this.collisionOptions = { ...this.collisionOptions, ...options };
    this.applyCollisionOptions();
    this.requestRender();
    return this.collisionInfo();
  }

  collisionInfo(): CollisionInfo {
    const payload = this.collisionPayloadData;
    const model = this.collisionModel;
    return {
      hasPayload: payload !== null,
      entryName: payload?.entryName ?? null,
      payloadModels: payload?.models.length ?? 0,
      supportedModels: payload?.supportedModels ?? 0,
      unsupportedModels: payload?.unsupportedModels ?? 0,
      modelIndex: this.collisionModelIndex,
      modelName: model?.name ?? null,
      modelMagic: model?.magic ?? null,
      modelId: model?.modelId ?? null,
      bodyStatus: model?.bodyStatus ?? null,
      bodySupported: model?.bodySupported ?? false,
      matchedByName: this.collisionMatchedByName,
      spheres: model?.spheres.length ?? 0,
      spheresDrawn: this.collisionSpheresDrawn,
      spheresTruncated: (model?.spheres.length ?? 0) > this.collisionSpheresDrawn,
      boxes: model?.boxes.length ?? 0,
      boxesDrawn: this.collisionBoxesDrawn,
      boxesTruncated: (model?.boxes.length ?? 0) > this.collisionBoxesDrawn,
      vertices: model?.mesh?.vertexCount ?? 0,
      faces: model?.mesh?.faceCount ?? 0,
      faceGroups: model?.faceGroups.length ?? 0,
      shadowFaces: model?.shadow ? model.shadow.indices.length / 3 : 0,
      materialMin: model?.materialMin ?? null,
      materialMax: model?.materialMax ?? null,
      boundsAvailable: model !== null && (model.magic === "COL2" || model.magic === "COL3"),
      modelHidden: this.collisionOptions.hideModel && this.currentRoot !== null,
      options: { ...this.collisionOptions },
      objects: {
        solid: this.collisionSolid ? 1 : 0,
        wireframe: this.collisionWire ? 1 : 0,
        shadow: this.collisionShadow ? 1 : 0,
        primitives: this.collisionPrimitives.children.length,
        bounds: this.collisionBounds.children.length,
        faceGroups: this.collisionFaceGroups.children.length,
      },
      measurement: model ? measureCollision(model) : null,
      selected:
        model && this.collisionSelection
          ? describeCollisionElement(model, this.collisionSelection)
          : null,
    };
  }

  private applyCollisionOptions(): void {
    const o = this.collisionOptions;
    this.collisionRoot.visible = o.visible && this.collisionModel !== null;
    if (this.collisionSolid) {
      this.collisionSolid.visible = o.solid;
    }
    if (this.collisionWire) {
      this.collisionWire.visible = o.wireframe;
    }
    if (this.collisionShadow) {
      this.collisionShadow.visible = o.shadow;
    }
    this.collisionBounds.visible = o.bounds;
    this.collisionPrimitives.visible = o.primitives;
    this.collisionFaceGroups.visible = o.faceGroups;
    // hideModel hides the GLB root only; per-mesh visibility from the
    // display mode (e.g. bbox) is untouched, and the model bbox helper
    // follows hideModel while remembering the display mode.
    if (this.currentRoot) {
      this.currentRoot.visible = !o.hideModel;
    }
    if (this.bboxHelper) {
      this.bboxHelper.visible = this.displayMode === "bbox" && !o.hideModel;
    }
  }

  private buildCollisionGeometry(model: CollisionModelOut): void {
    // --- solid mesh: non-indexed, per-face colour from the material byte.
    if (model.mesh && model.mesh.indices.length >= 3) {
      const { positions, indices, faceMaterials } = model.mesh;
      const faceCount = Math.floor(indices.length / 3);
      const pos = new Float32Array(faceCount * 9);
      const col = new Float32Array(faceCount * 9);
      const color = new THREE.Color();
      for (let f = 0; f < faceCount; f += 1) {
        materialColor(faceMaterials[f] ?? 0, color);
        for (let k = 0; k < 3; k += 1) {
          const vi = indices[f * 3 + k] * 3;
          const o = f * 9 + k * 3;
          // GTA (x, y, z) -> Three (x, z, -y)
          pos[o] = positions[vi];
          pos[o + 1] = positions[vi + 2];
          pos[o + 2] = -positions[vi + 1];
          col[o] = color.r;
          col[o + 1] = color.g;
          col[o + 2] = color.b;
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(col, 3));
      geometry.computeVertexNormals();
      this.collisionSolid = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
          roughness: 0.65,
          metalness: 0,
          depthWrite: false,
        }),
      );
      this.collisionSolid.renderOrder = 10;
      this.collisionRoot.add(this.collisionSolid);

      // --- wireframe: unique undirected edges only.
      const edges = new Set<number>();
      const edgePos: number[] = [];
      const pushVertex = (index: number): void => {
        const vi = index * 3;
        edgePos.push(positions[vi], positions[vi + 2], -positions[vi + 1]);
      };
      for (let f = 0; f < faceCount; f += 1) {
        for (let k = 0; k < 3; k += 1) {
          const a = indices[f * 3 + k];
          const b = indices[f * 3 + ((k + 1) % 3)];
          if (a === b) {
            continue;
          }
          const key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
          if (edges.has(key)) {
            continue;
          }
          edges.add(key);
          pushVertex(a);
          pushVertex(b);
        }
      }
      const wireGeometry = new THREE.BufferGeometry();
      wireGeometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(edgePos), 3),
      );
      this.collisionWire = new THREE.LineSegments(
        wireGeometry,
        new THREE.LineBasicMaterial({ color: 0x35e0d6, transparent: true, opacity: 0.85 }),
      );
      this.collisionWire.renderOrder = 11;
      this.collisionRoot.add(this.collisionWire);
    }

    // --- shadow mesh overlay (distinct colour, off by default).
    if (model.shadow && model.shadow.indices.length >= 3) {
      const { positions, indices } = model.shadow;
      const faceCount = Math.floor(indices.length / 3);
      const pos = new Float32Array(faceCount * 9);
      for (let f = 0; f < faceCount; f += 1) {
        for (let k = 0; k < 3; k += 1) {
          const vi = indices[f * 3 + k] * 3;
          const o = f * 9 + k * 3;
          pos[o] = positions[vi];
          pos[o + 1] = positions[vi + 2];
          pos[o + 2] = -positions[vi + 1];
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geometry.computeVertexNormals();
      this.collisionShadow = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          color: 0xff7d6b,
          transparent: true,
          opacity: 0.35,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      this.collisionShadow.renderOrder = 9;
      this.collisionRoot.add(this.collisionShadow);
    }

    // --- spheres and boxes from the file, capped per primitive kind.
    const sphereGeometry = new THREE.SphereGeometry(1, 14, 10);
    const sphereMaterials = new Map<number, THREE.MeshBasicMaterial>();
    this.collisionSpheresDrawn = Math.min(model.spheres.length, MAX_PRIMITIVE_HELPERS);
    for (let i = 0; i < this.collisionSpheresDrawn; i += 1) {
      const sphere = model.spheres[i];
      const materialByte = sphere.surface[0] ?? 0;
      let material = sphereMaterials.get(materialByte);
      if (!material) {
        material = new THREE.MeshBasicMaterial({
          color: materialColor(materialByte, new THREE.Color()),
          wireframe: true,
          transparent: true,
          opacity: 0.8,
        });
        sphereMaterials.set(materialByte, material);
      }
      const mesh = new THREE.Mesh(sphereGeometry, material);
      const [cx, cy, cz] = sphere.center;
      mesh.position.set(cx, cz, -cy);
      mesh.scale.setScalar(Math.max(sphere.radius, 0.0001));
      mesh.renderOrder = 11;
      mesh.userData.collisionSelection = { kind: "sphere", index: i } satisfies CollisionSelection;
      this.collisionPrimitives.add(mesh);
    }
    if (this.collisionSpheresDrawn === 0) {
      sphereGeometry.dispose();
    }

    this.collisionBoxesDrawn = Math.min(model.boxes.length, MAX_PRIMITIVE_HELPERS);
    for (let i = 0; i < this.collisionBoxesDrawn; i += 1) {
      const box = model.boxes[i];
      const helper = new THREE.Box3Helper(
        gtaBoxToThree(box.min, box.max),
        materialColor(box.surface[0] ?? 0, new THREE.Color()),
      );
      helper.renderOrder = 11;
      helper.userData.collisionSelection = { kind: "box", index: i } satisfies CollisionSelection;
      this.collisionPrimitives.add(helper);
    }

    // --- P11-4 face-group boxes (spatial organization from the file).
    const groupCap = Math.min(model.faceGroups.length, MAX_PRIMITIVE_HELPERS);
    for (let i = 0; i < groupCap; i += 1) {
      const g = model.faceGroups[i];
      const helper = new THREE.Box3Helper(
        gtaBoxToThree(g.min, g.max),
        new THREE.Color(0xffc46b),
      );
      helper.renderOrder = 11;
      helper.userData.collisionSelection = { kind: "faceGroup", index: i } satisfies CollisionSelection;
      this.collisionFaceGroups.add(helper);
    }

    // --- header bounds, only when the header layout is verified (COL2/COL3).
    if (model.magic === "COL2" || model.magic === "COL3") {
      const bbox = new THREE.Box3Helper(
        gtaBoxToThree(model.bboxMin, model.bboxMax),
        new THREE.Color(0x8d7dff),
      );
      bbox.renderOrder = 12;
      this.collisionBounds.add(bbox);
      const [sx, sy, sz, radius] = model.boundingSphere;
      if (radius > 0) {
        const sphere = new THREE.Mesh(
          new THREE.SphereGeometry(radius, 24, 16),
          new THREE.MeshBasicMaterial({
            color: 0xffc46b,
            wireframe: true,
            transparent: true,
            opacity: 0.5,
          }),
        );
        sphere.position.set(sx, sz, -sy);
        sphere.renderOrder = 12;
        this.collisionBounds.add(sphere);
      }
    }
  }

  private clearCollisionGeometry(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const disposeObject = (obj: THREE.Object3D): void => {
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry) {
          geometries.add(mesh.geometry);
        }
        const mat = (child as THREE.Mesh).material as
          | THREE.Material
          | THREE.Material[]
          | undefined;
        if (Array.isArray(mat)) {
          mat.forEach((m) => materials.add(m));
        } else if (mat) {
          materials.add(mat);
        }
      });
    };
    for (const obj of [this.collisionSolid, this.collisionWire, this.collisionShadow]) {
      if (obj) {
        this.collisionRoot.remove(obj);
        disposeObject(obj);
      }
    }
    this.collisionSolid = null;
    this.collisionWire = null;
    this.collisionShadow = null;
    for (const group of [this.collisionPrimitives, this.collisionBounds, this.collisionFaceGroups]) {
      for (const child of [...group.children]) {
        group.remove(child);
        disposeObject(child);
      }
    }
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    this.collisionSpheresDrawn = 0;
    this.collisionBoxesDrawn = 0;
    this.collisionSelection = null;
    if (this.collisionHighlight) {
      this.collisionRoot.remove(this.collisionHighlight);
      this.collisionHighlight = null;
    }
  }

  /** P11-4: raycast pick of a collision face/primitive at client coords. */
  pickCollision(clientX: number, clientY: number): CollisionElementInfo | null {
    const model = this.collisionModel;
    if (!model || !this.collisionOptions.visible) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const targets: THREE.Object3D[] = [];
    if (this.collisionSolid?.visible) targets.push(this.collisionSolid);
    if (this.collisionOptions.primitives) targets.push(...this.collisionPrimitives.children);
    if (this.collisionOptions.faceGroups) targets.push(...this.collisionFaceGroups.children);
    const hits = ray.intersectObjects(targets, false);
    let selection: CollisionSelection | null = null;
    for (const hit of hits) {
      if (hit.object === this.collisionSolid && hit.faceIndex !== undefined && hit.faceIndex !== null) {
        selection = { kind: "face", index: hit.faceIndex };
        break;
      }
      const tagged = hit.object.userData.collisionSelection as CollisionSelection | undefined;
      if (tagged) {
        selection = tagged;
        break;
      }
    }
    return this.selectCollision(selection);
  }

  /** P11-4: select (or clear) a collision element + highlight it. */
  selectCollision(selection: CollisionSelection | null): CollisionElementInfo | null {
    this.collisionSelection = selection;
    if (this.collisionHighlight) {
      this.collisionRoot.remove(this.collisionHighlight);
      const h = this.collisionHighlight as THREE.Mesh;
      h.geometry?.dispose();
      (h.material as THREE.Material | undefined)?.dispose();
      this.collisionHighlight = null;
    }
    const model = this.collisionModel;
    const info = model && selection ? describeCollisionElement(model, selection) : null;
    if (model && selection && info) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffe14d, wireframe: true, transparent: true, opacity: 0.95, depthTest: false,
      });
      let highlight: THREE.Object3D | null = null;
      if (selection.kind === "face" && model.mesh) {
        const { positions, indices } = model.mesh;
        const pos = new Float32Array(9);
        for (let k = 0; k < 3; k += 1) {
          const vi = indices[selection.index * 3 + k] * 3;
          pos[k * 3] = positions[vi];
          pos[k * 3 + 1] = positions[vi + 2];
          pos[k * 3 + 2] = -positions[vi + 1];
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        geo.setIndex([0, 1, 2]);
        highlight = new THREE.Mesh(geo, mat);
      } else if (selection.kind === "sphere" && model.spheres[selection.index]) {
        const sp = model.spheres[selection.index];
        highlight = new THREE.Mesh(new THREE.SphereGeometry(Math.max(sp.radius, 0.0001), 18, 12), mat);
        highlight.position.set(sp.center[0], sp.center[2], -sp.center[1]);
      } else {
        const box = selection.kind === "box" ? model.boxes[selection.index] : model.faceGroups[selection.index];
        if (box) {
          const three = gtaBoxToThree(box.min, box.max);
          const size = new THREE.Vector3();
          const center = new THREE.Vector3();
          three.getSize(size);
          three.getCenter(center);
          highlight = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), mat);
          highlight.position.copy(center);
        }
      }
      if (highlight) {
        highlight.renderOrder = 20;
        this.collisionHighlight = highlight;
        this.collisionRoot.add(highlight);
      } else {
        mat.dispose();
      }
    }
    this.requestRender();
    this.onCollisionSelect?.(info);
    return info;
  }

  dispose(): void {
    this.setCollision(null);
    this.disposed = true;
    this.pause();
    this.resolveResize.disconnect();
    this.renderer.domElement.removeEventListener("pointerdown", this.onPointerDown);
    this.renderer.domElement.removeEventListener("pointerup", this.onPointerUp);
    this.clearCache();
    this.controls.dispose();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.axes.geometry.dispose();
    (this.axes.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

function createViewerGrid(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uStep: { value: 1 },
      uFadeCenter: { value: new THREE.Vector2(0, 0) },
      uFadeStart: { value: 132 },
      uFadeEnd: { value: 240 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      uniform float uStep;
      uniform vec2 uFadeCenter;
      uniform float uFadeStart;
      uniform float uFadeEnd;
      float gridLine(vec2 coord, float step) {
        vec2 scaled = coord / step;
        vec2 grid = abs(fract(scaled - 0.5) - 0.5) / fwidth(scaled);
        return 1.0 - min(min(grid.x, grid.y), 1.0);
      }
      void main() {
        vec2 coord = vWorld.xz;
        float minor = gridLine(coord, uStep);
        float major = gridLine(coord, uStep * 10.0);
        vec2 axisDist = abs(coord) / fwidth(coord);
        float axis = 1.0 - min(min(axisDist.x, axisDist.y), 1.0);
        vec3 color = vec3(0.165, 0.204, 0.275);
        float alpha = minor * 0.55;
        color = mix(color, vec3(0.23, 0.32, 0.42), major);
        alpha = max(alpha, major * 0.8);
        color = mix(color, vec3(0.208, 0.878, 0.839), axis);
        alpha = max(alpha, axis * 0.85);
        float dist = distance(coord, uFadeCenter);
        alpha *= 1.0 - smoothstep(uFadeStart, uFadeEnd, dist);
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(480, 480), material);
  grid.name = "viewer-endless-grid";
  grid.rotation.x = -Math.PI / 2;
  grid.position.y = 0;
  grid.frustumCulled = false;
  grid.renderOrder = -1;
  grid.raycast = () => {};
  return grid;
}

function stripExtension(name: string): string {
  return name.replace(/\.(dff|col|txd)$/i, "");
}

/**
 * Deterministic colour per material byte (golden-angle hue). The byte is an
 * index into the game's material table; names are not verified, so the UI
 * labels this as colour-by-index only.
 */
function materialColor(material: number, out: THREE.Color): THREE.Color {
  const hue = ((material * 137.508) % 360) / 360;
  return out.setHSL(hue, 0.65, 0.55);
}

/** GTA AABB (Z-up) -> Three AABB (Y-up): (x, y, z) -> (x, z, -y) flips Y. */
function gtaBoxToThree(
  min: [number, number, number],
  max: [number, number, number],
): THREE.Box3 {
  return new THREE.Box3(
    new THREE.Vector3(min[0], min[2], -max[1]),
    new THREE.Vector3(max[0], max[2], -min[1]),
  );
}
