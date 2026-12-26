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
  private grid: THREE.GridHelper;
  private axes: THREE.AxesHelper;
  private bboxHelper: THREE.Box3Helper | null = null;
  private lights: { ambient: THREE.AmbientLight; key: THREE.DirectionalLight; fill: THREE.DirectionalLight; hemi: THREE.HemisphereLight };
  private currentRoot: THREE.Group | null = null;
  private cache = new Map<string, CachedModel>();
  private displayMode: DisplayMode = "textured";
  private r3fIdle = true;
  private rafHandle = 0;
  private resolveResize: ResizeObserver;
  private disposed = false;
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

    // Helpers
    this.grid = new THREE.GridHelper(20, 40, 0x35e0d6, 0x2a3446);
    const gridMat = this.grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.5;
    this.grid.position.y = 0;
    this.scene.add(this.grid);

    this.axes = new THREE.AxesHelper(2);
    this.scene.add(this.axes);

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
      this.bboxHelper.visible = mode === "bbox";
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
      this.bboxHelper.visible = this.displayMode === "bbox";
      this.scene.add(this.bboxHelper);
    }

    this.applyDisplayMode(entry.root);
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

  dispose(): void {
    this.disposed = true;
    this.pause();
    this.resolveResize.disconnect();
    this.clearCache();
    this.controls.dispose();
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.axes.geometry.dispose();
    (this.axes.material as THREE.Material).dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
