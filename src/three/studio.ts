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
import { gtaToThreePosition, gtaTransformToThree, threeToGtaTransform, threeToGtaPosition } from "../lib/coords";
import {
  normalizePlacementRotation,
  snapPlacementPoint,
  type PlacementHit,
} from "../studio/placement";
import type { SceneItem, TransformValues } from "../studio/model";
import type { Vec3 as GtaVec3 } from "../studio/environment";
import {
  ORBIT_SCREEN_SPACE_PANNING,
  endlessGridLayout,
  orbitMouseButtons,
  type EndlessGridLayout,
  type OrbitMouseAction,
} from "../studio/viewport";
import {
  cloneMaterials,
  validateMaterials,
  type MaterialSlot,
} from "../studio/material";
import {
  argbParts,
  buildTemplateSlotMap,
  layoutMaterialText,
  mapSlot,
  materialSizeDims,
  materialsSignature,
  planSlotPreview,
  provenanceFromUserData,
  type SlotMappingBasis,
  type TemplateSlotMap,
  type TextureLoadState,
} from "../studio/material-preview";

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
  /** Material preview status changed (texture arrived, mapping, …). */
  onMaterialPreviewChange?(id: string): void;
  /** P9-5 placement ghost moved (null = pointer has no hit). */
  onPlacementMove?(hit: PlacementHit | null): void;
  /** P9-5 placement click: commit one object at this hit. */
  onPlacementCommit?(hit: PlacementHit): void;
}

export interface PlacementInfo {
  active: boolean;
  entryName: string | null;
  rotationDeg: number;
  snapStep: number | null;
  ghostLoaded: boolean;
  hit: PlacementHit | null;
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
  /** Unique materials in primitive traversal order (P7-4 preview). */
  materials: THREE.Material[];
  /** SA-MP materialindex -> template material mapping (P7-4). */
  slotMap: TemplateSlotMap;
}

/** Per-slot preview outcome for one item (inspector + validation). */
export interface MaterialPreviewSlotStatus {
  slot: number;
  kind: string;
  basis: SlotMappingBasis;
  /** Mapping note (provenance / assumption / unmapped reason). */
  note: string;
  /** What the preview shows for this slot. */
  status: string;
  applied: boolean;
}

export interface MaterialPreviewStatus {
  itemId: string;
  entryName: string;
  signature: string;
  templateLoaded: boolean;
  mappingBasis: SlotMappingBasis | null;
  geometryCount: number;
  materialCount: number;
  slots: MaterialPreviewSlotStatus[];
}

export interface MaterialPreviewInfo {
  itemsWithMaterials: number;
  overrideMaterials: number;
  previewTextures: number;
  texturesLoaded: number;
  texturesMissing: number;
  texturesPending: number;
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
  materials: THREE.Material[];
} {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const primitives: TemplatePrimitive[] = [];
  const localBox = new THREE.Box3();
  let hasMaterialArray = false;
  const materials: THREE.Material[] = [];
  const seenMaterials = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    // P7-4: unique materials in traversal order, including material
    // arrays (preview overrides apply per mesh material either way).
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!seenMaterials.has(m)) {
        seenMaterials.add(m);
        materials.push(m);
      }
    }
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
  return { primitives, localBox, hasMaterialArray, materials };
}

export class Studio3D {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private orbit: OrbitControls;
  private transform: TransformControls;
  private anchor: THREE.Object3D;
  private grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private gridLayout: EndlessGridLayout | null = null;
  private axes: THREE.AxesHelper;
  private loadGlb: (entryName: string) => Promise<ArrayBuffer>;
  /** P7-4: TXD raster -> PNG data URI ("" = raster not in the index). */
  private loadTexture: ((txdEntry: string, textureName: string) => Promise<string>) | null;
  private events: StudioEvents;

  private templates = new Map<string, Template>();
  private templatePromises = new Map<string, Promise<Template | null>>();
  private items = new Map<string, THREE.Group>();
  private instanced = new Map<string, InstancedEntryState>();
  private entryCounts = new Map<string, number>();
  /** Items without material slots per entry (only those may instance). */
  private plainEntryCounts = new Map<string, number>();
  /** Item ids currently rendered through an InstancedMesh slot. */
  private instancedItemIds = new Set<string>();
  /** Material slots per item (clone), the preview source of truth. */
  private itemMaterials = new Map<string, MaterialSlot[]>();
  private itemPreviewStatuses = new Map<string, MaterialPreviewStatus>();
  /** Shared preview override materials, keyed entry|signature|templateMat. */
  private overrideMaterials = new Map<string, THREE.Material>();
  /** Replacement/canvas textures by source key, shared across items. */
  private previewTextures = new Map<string, THREE.Texture>();
  private textureStates = new Map<string, TextureLoadState>();
  private texturePromises = new Map<string, Promise<THREE.Texture | null>>();
  /** Override materials waiting for a replacement texture to arrive. */
  private textureWaiters = new Map<string, Set<THREE.Material>>();
  private dirtyInstanced = new Set<string>();
  private instancedFlushQueued = false;
  private helpers: THREE.BoxHelper[] = [];
  private selection: string[] = [];
  /** P9-1 locked item ids: unpickable, unselectable, gizmo-proof. */
  private lockedIds = new Set<string>();

  private isLocked(id: string): boolean {
    return this.lockedIds?.has(id) ?? false;
  }

  private recordLocked(item: SceneItem): void {
    // ??= keeps headless harnesses that build Studio3D via
    // Object.create (no field initializers) working.
    this.lockedIds ??= new Set<string>();
    if (item.locked) this.lockedIds.add(item.instanceId);
    else this.lockedIds.delete(item.instanceId);
  }

  private raycaster = new THREE.Raycaster();
  private pointerDown: { x: number; y: number } | null = null;
  // P9-5 placement mode: ghost preview + surface/grid raycast. The
  // ghost is never a scene item, never pickable, and never exported.
  private placementEntry: string | null = null;
  private placementRotationDeg = 0;
  private placementSnapStep: number | null = null;
  private placementGhost: THREE.Group | null = null;
  private placementGhostLoaded = false;
  private placementTemplate: Template | null = null;
  private placementHit: PlacementHit | null = null;
  private placementToken = 0;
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
  /** P9-6: grid centre follows the orbit target, snapped to steps. */
  private gridFollow = true;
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
    loadTexture?: (txdEntry: string, textureName: string) => Promise<string>,
  ) {
    this.container = container;
    this.loadGlb = loadGlb;
    this.events = events;
    this.loadTexture = loadTexture ?? null;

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
    // Tombol dinyatakan eksplisit (saran Bent 2026-12-28): kiri
    // memutar kamera, kanan pan kamera menyusuri tanah — tidak ada
    // tombol yang menggeser objek; objek hanya bergerak lewat gizmo
    // klik kiri pada handle. Context menu dicegah agar pan kanan
    // tidak terganggu (OrbitControls juga mencegahnya; ini sabuk
    // pengaman bila urutan listener berubah).
    this.applyOrbitMouseButtons(false);
    this.orbit.enablePan = true;
    this.orbit.screenSpacePanning = ORBIT_SCREEN_SPACE_PANNING;
    this.renderer.domElement.addEventListener("contextmenu", (event) => {
      event.preventDefault();
    });
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.1;
    this.orbit.rotateSpeed = 0.85;
    this.orbit.zoomSpeed = 1.0;
    this.orbit.panSpeed = 0.9;
    this.orbit.minDistance = 0.2;
    this.orbit.maxDistance = 9000;
    this.orbit.target.set(0, 0, 0);
    this.orbit.addEventListener("change", () => {
      this.updateGridFollow();
      this.requestRender();
    });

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
    this.updateGridFollow();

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
    this.renderer.domElement.addEventListener("pointermove", this.onPointerMove);
    this.renderer.domElement.addEventListener("pointerleave", this.onPointerLeave);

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

  /** Applies the pure viewport mouse-button rule to OrbitControls. */
  private applyOrbitMouseButtons(placing: boolean): void {
    const map = (action: OrbitMouseAction): THREE.MOUSE =>
      action === "rotate"
        ? THREE.MOUSE.ROTATE
        : action === "dolly"
          ? THREE.MOUSE.DOLLY
          : action === "pan"
            ? THREE.MOUSE.PAN
            : (-1 as THREE.MOUSE);
    const buttons = orbitMouseButtons(placing);
    this.orbit.mouseButtons = {
      LEFT: map(buttons.LEFT),
      MIDDLE: map(buttons.MIDDLE),
      RIGHT: map(buttons.RIGHT),
    };
  }

  /**
   * Grid tanpa ujung (saran Bent 2026-12-28): satu bidang shader
   * yang garisnya dihitung dari koordinat dunia pada kelipatan step
   * (minor) dan 10x step (major), memudar mengikuti jarak dari target
   * kamera. Tidak ada tepi petak yang terlihat; batas jujurnya
   * bidang besar + fade (lihat endlessGridLayout), bukan tak hingga
   * matematis. Satu draw call, tidak pernah ikut raycast picking /
   * placement (target raycast hanya item scene + bidang matematika
   * z=0), dan garis bergerak bersama dunia saat pan karena terkunci
   * koordinat dunia, bukan posisi bidang.
   */
  private createGrid(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uStep: { value: this.gridStep ?? 1 },
        // Pusat fade dalam koordinat Three XZ (x = GTA X, z = -GTA Y).
        uFadeCenter: { value: new THREE.Vector2(0, 0) },
        uFadeStart: { value: 100 },
        uFadeEnd: { value: 200 },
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
          // Garis sumbu dunia x=0 / z=0, cyan seperti grid lama.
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
    const grid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    grid.name = "studio-endless-grid";
    grid.rotation.x = -Math.PI / 2;
    grid.position.y = 0;
    grid.frustumCulled = false;
    grid.renderOrder = -1;
    // Grid bukan objek: tidak pernah kena picking/placement raycast.
    grid.raycast = () => {};
    grid.visible = this.gridVisible;
    return grid;
  }

  setGrid(visible: boolean, size: number, step: number): void {
    const nextSize = Math.max(1, Math.min(5000, size));
    const nextStep = Math.max(0.1, Math.min(nextSize, step));
    this.gridVisible = visible;
    this.gridSize = nextSize;
    this.gridStep = nextStep;
    if (this.grid) {
      this.grid.visible = visible;
      this.grid.material.uniforms.uStep.value = nextStep;
    }
    this.updateGridFollow();
    this.requestRender();
  }

  /**
   * P9-6 grid follow, sekarang untuk grid tanpa ujung: pusat bidang
   * mengikuti target ter-snap langkah (follow on) atau origin
   * (follow off), tetapi garis shader terkunci koordinat dunia dan
   * fade selalu berpusat di target, jadi follow off tidak memotong
   * grid — bidang membesar menutupi lingkaran fade dari origin.
   * Guards keep headless Object.create harnesses working.
   */
  setGridFollow(enabled: boolean): void {
    this.gridFollow = enabled;
    this.updateGridFollow();
    this.requestRender();
  }

  private updateGridFollow(): void {
    if (!this.grid || !this.orbit) return;
    const target = this.viewTargetGta();
    const layout = endlessGridLayout({
      follow: this.gridFollow ?? true,
      target,
      cameraDistance: this.camera.position.distanceTo(this.orbit.target),
      step: this.gridStep ?? 1,
      gridSize: this.gridSize ?? 100,
    });
    this.gridLayout = layout;
    // GTA (cx, cy, 0) -> Three (cx, 0, -cy); bidang satuan diskala extent.
    this.grid.position.set(layout.center[0], 0, -layout.center[1]);
    this.grid.scale.set(layout.extent, layout.extent, 1);
    const uniforms = this.grid.material.uniforms;
    uniforms.uStep.value = layout.step;
    uniforms.uFadeCenter.value.set(layout.fadeCenter[0], -layout.fadeCenter[1]);
    uniforms.uFadeStart.value = layout.fadeStart;
    uniforms.uFadeEnd.value = layout.fadeEnd;
  }

  /** Grid state for validation: centre in GTA X/Y. */
  gridInfo(): {
    visible: boolean;
    size: number;
    step: number;
    follow: boolean;
    centerGta: [number, number];
    endless: boolean;
    extent: number;
    fadeStart: number;
    fadeEnd: number;
    fadeCenterGta: [number, number];
  } {
    const pos = this.grid?.position;
    const layout = this.gridLayout;
    return {
      visible: this.gridVisible ?? true,
      size: this.gridSize ?? 100,
      step: this.gridStep ?? 1,
      follow: this.gridFollow ?? true,
      centerGta: pos ? [round6(pos.x), round6(-pos.z)] : [0, 0],
      endless: true,
      extent: layout ? round6(layout.extent) : 0,
      fadeStart: layout ? round6(layout.fadeStart) : 0,
      fadeEnd: layout ? round6(layout.fadeEnd) : 0,
      fadeCenterGta: layout
        ? [round6(layout.fadeCenter[0]), round6(layout.fadeCenter[1])]
        : [0, 0],
    };
  }

  /** Viewport mouse/pan state for validation. */
  viewportInfo(): {
    mouseButtons: { LEFT: string; MIDDLE: string; RIGHT: string };
    screenSpacePanning: boolean;
    panEnabled: boolean;
    placing: boolean;
    grid: ReturnType<Studio3D["gridInfo"]>;
  } {
    const name = (value: THREE.MOUSE | null | undefined): string =>
      value === THREE.MOUSE.ROTATE
        ? "rotate"
        : value === THREE.MOUSE.DOLLY
          ? "dolly"
          : value === THREE.MOUSE.PAN
            ? "pan"
            : "none";
    const buttons = this.orbit?.mouseButtons;
    return {
      mouseButtons: {
        LEFT: buttons ? name(buttons.LEFT) : "none",
        MIDDLE: buttons ? name(buttons.MIDDLE) : "none",
        RIGHT: buttons ? name(buttons.RIGHT) : "none",
      },
      screenSpacePanning: this.orbit?.screenSpacePanning ?? true,
      panEnabled: this.orbit?.enablePan ?? false,
      placing: this.placementEntry !== null,
      grid: this.gridInfo(),
    };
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
    // Locked items can never enter the selection (P9-1), whatever the
    // caller passes; the gizmo anchor therefore never covers them.
    this.selection = ids.filter((id) => this.items.has(id) && !this.isLocked(id));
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
        let helper: THREE.BoxHelper;
        if (this.instancedItemIds.has(id)) {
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

  private onPointerMove = (event: PointerEvent): void => {
    if (!this.placementEntry) return;
    this.updatePlacementAt(event.clientX, event.clientY);
  };

  private onPointerLeave = (): void => {
    if (!this.placementEntry) return;
    this.placementHit = null;
    if (this.placementGhost) this.placementGhost.visible = false;
    this.events.onPlacementMove?.(null);
    this.requestRender();
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.pointerDown) return;
    const start = this.pointerDown;
    this.pointerDown = null;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved > 4 || this.gizmoEngaged || this.transformDragging) {
      return;
    }
    if (this.placementEntry) {
      // Placement mode owns left-click: commit, never select.
      const hit = this.placementPointAt(event.clientX, event.clientY);
      if (hit) {
        this.applyPlacementHit(hit);
        this.events.onPlacementCommit?.(hit);
      }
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
    for (const [id, group] of this.items) {
      // Material-bearing items keep per-instance clones even when plain
      // duplicates of the same entry are instanced (P7-4), so picking
      // must test the item, not the entry.
      if (group.visible && !this.instancedItemIds.has(id)) targets.push(group);
    }
    for (const state of this.instanced.values()) {
      targets.push(...state.meshes);
    }
    const hits = targets.length > 0 ? this.raycaster.intersectObjects(targets, true) : [];

    for (const hit of hits) {
      const entry = hit.object.userData?.instancedEntry as string | undefined;
      if (entry && typeof hit.instanceId === "number") {
        const id = this.instanced.get(entry)?.slotToId[hit.instanceId];
        // Locked: picking passes through to the next hit behind it.
        if (id && this.items.get(id)?.visible && !this.isLocked(id)) return id;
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
      if (candidate && this.items.get(candidate)?.visible && !this.isLocked(candidate)) return candidate;
    }
    return null;
  }

  // ------------------------------------------------------- placement (P9-5)

  /**
   * Enters placement mode for one library entry (null exits). Orbit
   * left-drag and the gizmo are disabled while placing so a click can
   * never rotate the camera or grab a handle instead of placing;
   * right-drag pan and wheel zoom stay available. The ghost is a
   * translucent clone of the template (placeholder box until it
   * loads) and follows the surface/grid raycast.
   */
  async setPlacement(
    entryName: string | null,
    opts?: { rotationDeg?: number; snapStep?: number | null },
  ): Promise<PlacementInfo> {
    const token = ++this.placementToken;
    this.clearPlacementGhost();
    this.placementEntry = entryName;
    this.placementHit = null;
    if (opts?.rotationDeg !== undefined) {
      this.placementRotationDeg = normalizePlacementRotation(opts.rotationDeg);
    }
    if (opts?.snapStep !== undefined) this.placementSnapStep = opts.snapStep;
    const placing = entryName !== null;
    this.applyOrbitMouseButtons(placing);
    this.transform.enabled = !placing;
    this.transform.getHelper().visible = !placing && this.selection.length > 0;
    this.renderer.domElement.style.cursor = placing ? "crosshair" : "";
    if (!placing) {
      this.requestRender();
      return this.placementInfo();
    }
    // Placeholder until the real template arrives.
    const ghost = new THREE.Group();
    ghost.name = "studio-placement-ghost";
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        color: SELECT_COLOR,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
        wireframe: true,
      }),
    );
    box.position.y = 0.5;
    ghost.add(box);
    ghost.visible = false;
    this.scene.add(ghost);
    this.placementGhost = ghost;
    this.placementGhostLoaded = false;
    const tpl = await this.ensureTemplate(entryName);
    if (this.disposed || token !== this.placementToken || this.placementEntry !== entryName) {
      return this.placementInfo();
    }
    if (tpl && !tpl.disposed && this.placementGhost === ghost) {
      ghost.clear();
      const clone = tpl.root.clone(true);
      clone.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const ghostMat = (m: THREE.Material): THREE.Material => {
          const copy = m.clone();
          copy.transparent = true;
          copy.opacity = 0.55;
          copy.depthWrite = false;
          return copy;
        };
        obj.material = Array.isArray(obj.material)
          ? obj.material.map(ghostMat)
          : ghostMat(obj.material);
      });
      ghost.add(clone);
      this.placementGhostLoaded = true;
      // Hold a template ref so LRU eviction cannot dispose the
      // ghost's shared geometry while it is on screen.
      tpl.refs += 1;
      this.placementTemplate = tpl;
      if (this.placementHit) this.applyPlacementHit(this.placementHit);
    }
    this.requestRender();
    return this.placementInfo();
  }

  private clearPlacementGhost(): void {
    if (!this.placementGhost) return;
    this.scene.remove(this.placementGhost);
    this.placementGhost.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      // Ghost materials are clones; geometry belongs to the template
      // (or the placeholder box, whose geometry is ghost-owned).
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m.dispose();
      if (!this.placementGhostLoaded) obj.geometry.dispose();
    });
    this.placementGhost = null;
    this.placementGhostLoaded = false;
    if (this.placementTemplate) {
      this.placementTemplate.refs = Math.max(0, this.placementTemplate.refs - 1);
      this.placementTemplate = null;
    }
  }

  setPlacementRotation(degrees: number): PlacementInfo {
    this.placementRotationDeg = normalizePlacementRotation(degrees);
    if (this.placementHit) this.applyPlacementHit(this.placementHit);
    this.requestRender();
    return this.placementInfo();
  }

  setPlacementSnap(snapStep: number | null): PlacementInfo {
    this.placementSnapStep = snapStep;
    if (this.placementHit) {
      const hit: PlacementHit = {
        ...this.placementHit,
        point: snapPlacementPoint(this.placementHit.rawPoint, snapStep),
      };
      this.applyPlacementHit(hit);
    }
    return this.placementInfo();
  }

  placementInfo(): PlacementInfo {
    return {
      active: this.placementEntry !== null,
      entryName: this.placementEntry,
      rotationDeg: this.placementRotationDeg,
      snapStep: this.placementSnapStep,
      ghostLoaded: this.placementGhostLoaded,
      hit: this.placementHit
        ? { ...this.placementHit, point: [...this.placementHit.point] as PlacementHit["point"], rawPoint: [...this.placementHit.rawPoint] as PlacementHit["rawPoint"] }
        : null,
    };
  }

  private applyPlacementHit(hit: PlacementHit): void {
    this.placementHit = hit;
    if (this.placementGhost) {
      const t = gtaTransformToThree(hit.point, [0, 0, this.placementRotationDeg], [1, 1, 1]);
      this.placementGhost.position.set(t.position[0], t.position[1], t.position[2]);
      this.placementGhost.quaternion.set(
        t.quaternion[0], t.quaternion[1], t.quaternion[2], t.quaternion[3],
      );
      this.placementGhost.visible = true;
    }
    this.events.onPlacementMove?.(hit);
    this.requestRender();
  }

  /** Moves the ghost to client coordinates; returns the hit. */
  updatePlacementAt(clientX: number, clientY: number): PlacementHit | null {
    const hit = this.placementPointAt(clientX, clientY);
    if (hit) this.applyPlacementHit(hit);
    else {
      this.placementHit = null;
      if (this.placementGhost) this.placementGhost.visible = false;
      this.events.onPlacementMove?.(null);
      this.requestRender();
    }
    return hit;
  }

  /**
   * Raycast for placement: nearest visible scene surface (instanced
   * and locked items included — they are physical surfaces), else
   * the grid plane z = 0. Snap applies to x/y only.
   */
  placementPointAt(clientX: number, clientY: number): PlacementHit | null {
    this.flushInstanced();
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const targets: THREE.Object3D[] = [];
    for (const [id, group] of this.items) {
      if (group.visible && !this.instancedItemIds.has(id)) targets.push(group);
    }
    for (const state of this.instanced.values()) targets.push(...state.meshes);
    const hits = targets.length > 0 ? this.raycaster.intersectObjects(targets, true) : [];
    for (const hit of hits) {
      let hitId: string | null = null;
      const entry = hit.object.userData?.instancedEntry as string | undefined;
      if (entry && typeof hit.instanceId === "number") {
        hitId = this.instanced.get(entry)?.slotToId[hit.instanceId] ?? null;
        if (!hitId || !this.items.get(hitId)?.visible) continue;
      } else {
        let node: THREE.Object3D | null = hit.object;
        while (node) {
          const id = node.userData?.instanceId;
          if (typeof id === "string") {
            hitId = id;
            break;
          }
          node = node.parent;
        }
        if (!hitId || !this.items.get(hitId)?.visible) continue;
      }
      const raw = threeToGtaPosition([hit.point.x, hit.point.y, hit.point.z]);
      const rawPoint: PlacementHit["rawPoint"] = [
        round6(raw[0]), round6(raw[1]), round6(raw[2]),
      ];
      return {
        point: snapPlacementPoint(rawPoint, this.placementSnapStep),
        rawPoint,
        surface: "object",
        hitId,
      };
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const point = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, point)) return null;
    const raw = threeToGtaPosition([point.x, point.y, point.z]);
    const rawPoint: PlacementHit["rawPoint"] = [round6(raw[0]), round6(raw[1]), 0];
    return {
      point: snapPlacementPoint(rawPoint, this.placementSnapStep),
      rawPoint,
      surface: "grid",
      hitId: null,
    };
  }

  /** Client coordinates of a GTA point (validation + future overlays). */
  clientPointForGta(point: [number, number, number]): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const three = gtaToThreePosition(point);
    this.camera.updateMatrixWorld(true);
    const ndc = new THREE.Vector3(three[0], three[1], three[2]).project(this.camera);
    return {
      x: rect.left + (ndc.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-ndc.y * 0.5 + 0.5) * rect.height,
    };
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
        const { primitives, localBox, hasMaterialArray, materials } =
          templatePrimitivesOf(root);
        const tpl: Template = {
          root,
          stats: templateStatsOf(root),
          refs: 0,
          disposed: false,
          primitives,
          localBox,
          hasMaterialArray,
          materials,
          slotMap: buildTemplateSlotMap(
            materials.map((m) => provenanceFromUserData(m.userData)),
          ),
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
    const plainIds: string[] = [];
    const materialIds: string[] = [];
    for (const [id, group] of this.items) {
      if (group.userData.entryName !== entryName) continue;
      ids.push(id);
      // P7-4: only material-free items may share an InstancedMesh (one
      // material for every slot). Material-bearing items always keep a
      // per-instance clone with override materials, so a large plain
      // scene keeps the Phase 5/6 draw-call profile unchanged.
      if ((this.itemMaterials.get(id) ?? []).length === 0) plainIds.push(id);
      else materialIds.push(id);
    }
    const tpl = this.templates.get(entryName);
    const existing = this.instanced.get(entryName);
    const shouldInstance = Boolean(
      tpl &&
        !tpl.disposed &&
        !tpl.hasMaterialArray &&
        tpl.primitives.length > 0 &&
        (existing
          ? plainIds.length >= INSTANCED_RELEASE
          : plainIds.length >= INSTANCED_THRESHOLD),
    );

    if (!shouldInstance) {
      if (existing) {
        for (const id of existing.slotToId) this.instancedItemIds.delete(id);
        this.disposeInstancedMeshes(existing);
        this.instanced.delete(entryName);
        // Restore per-instance clones (shared geometry/materials, no re-parse).
        if (tpl && !tpl.disposed) {
          for (const id of ids) {
            const group = this.items.get(id);
            if (group && group.children.length === 0) {
              group.add(tpl.root.clone(true));
              this.applyMaterialPreview(id);
            }
          }
        }
        this.requestRender();
      }
      return;
    }
    if (!tpl) return;
    const instancedIds = plainIds;

    let state = existing;
    if (!state || state.capacity < instancedIds.length) {
      let capacity = Math.max(INSTANCED_THRESHOLD, state?.capacity ?? 0);
      while (capacity < instancedIds.length) capacity *= 2;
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

    for (const id of state.slotToId) this.instancedItemIds.delete(id);
    state.slotToId = instancedIds;
    for (const id of instancedIds) this.instancedItemIds.add(id);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    const tmp = new THREE.Matrix4();
    for (const [primIndex, prim] of tpl.primitives.entries()) {
      const mesh = state.meshes[primIndex];
      mesh.count = instancedIds.length;
      for (let slot = 0; slot < instancedIds.length; slot += 1) {
        const group = this.items.get(instancedIds[slot]);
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
    // Instanced items carry no clone children; material items keep
    // theirs (restored here when an item just gained material slots).
    for (const id of instancedIds) {
      const group = this.items.get(id);
      if (group && group.children.length > 0) group.clear();
    }
    for (const id of materialIds) {
      const group = this.items.get(id);
      if (group && group.children.length === 0) {
        group.add(tpl.root.clone(true));
        this.applyMaterialPreview(id);
      }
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
    this.itemMaterials.set(item.instanceId, cloneMaterials(item.materials));
    if ((item.materials ?? []).length === 0) {
      this.plainEntryCounts.set(
        item.entryName,
        (this.plainEntryCounts.get(item.entryName) ?? 0) + 1,
      );
    }
    this.applyItemTransform(group, item);
    group.visible = item.visible;
    this.recordLocked(item);
    this.attachTemplate(group, item);
    this.markInstancedDirty(item.entryName);
    this.requestRender();
  }

  /** Records an item's slots; returns true when plain/material flipped. */
  private recordItemMaterials(item: SceneItem): boolean {
    const before = this.itemMaterials.get(item.instanceId) ?? [];
    const after = cloneMaterials(item.materials);
    const wasPlain = before.length === 0;
    const isPlain = after.length === 0;
    this.itemMaterials.set(item.instanceId, after);
    if (wasPlain !== isPlain) {
      const delta = isPlain ? 1 : -1;
      this.plainEntryCounts.set(
        item.entryName,
        Math.max(0, (this.plainEntryCounts.get(item.entryName) ?? 0) + delta),
      );
      return true;
    }
    return false;
  }

  /** Instance = template.clone(true): geometry and materials stay shared. */
  private attachTemplate(group: THREE.Group, item: SceneItem): void {
    const willInstance = (): boolean =>
      (this.itemMaterials.get(item.instanceId) ?? []).length === 0 &&
      (this.instanced.has(item.entryName) ||
        (this.plainEntryCounts.get(item.entryName) ?? 0) >= INSTANCED_THRESHOLD);
    const cached = this.templates.get(item.entryName);
    if (cached && !cached.disposed) {
      if (!willInstance()) group.add(cached.root.clone(true));
      group.userData.template = cached;
      cached.refs += 1;
      this.applyMaterialPreview(item.instanceId);
      if (willInstance()) this.markInstancedDirty(item.entryName);
      return;
    }
    void this.ensureTemplate(item.entryName).then((loaded) => {
      if (!loaded || loaded.disposed) return;
      const current = this.items.get(item.instanceId);
      if (current !== group || group.userData.template) return;
      if (!willInstance()) group.add(loaded.root.clone(true));
      group.userData.template = loaded;
      loaded.refs += 1;
      this.applyMaterialPreview(item.instanceId);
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
    if ((this.itemMaterials.get(id) ?? []).length === 0) {
      this.plainEntryCounts.set(
        entry,
        Math.max(0, (this.plainEntryCounts.get(entry) ?? 1) - 1),
      );
    }
    this.itemMaterials.delete(id);
    this.lockedIds?.delete(id);
    this.itemPreviewStatuses.delete(id);
    this.instancedItemIds.delete(id);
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
    this.recordLocked(item);
    this.recordItemMaterials(item);
    // Material items need their clone back if instancing cleared it;
    // the instanced rebuild restores it, and the preview applies then.
    if (
      (item.materials ?? []).length > 0 &&
      group.children.length === 0 &&
      group.userData.template
    ) {
      group.add((group.userData.template as Template).root.clone(true));
    }
    this.applyMaterialPreview(item.instanceId);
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
    this.recordLocked(item);
    const flipped = this.recordItemMaterials(item);
    if (flipped) {
      // Plain <-> material changes instancing membership (P7-4).
      if (
        (item.materials ?? []).length > 0 &&
        group.children.length === 0 &&
        group.userData.template
      ) {
        group.add((group.userData.template as Template).root.clone(true));
      }
      this.applyMaterialPreview(item.instanceId);
      this.markInstancedDirty(item.entryName);
    } else {
      this.applyMaterialPreview(item.instanceId);
      if (this.instancedItemIds.has(item.instanceId)) {
        this.updateInstancedItem(item.instanceId);
      }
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

  /**
   * P7-4 template material provenance for the inspector/validation:
   * mapping basis plus each unique material's DFF geometry/indices/
   * texture name (null provenance = GLB without extras).
   */
  templateMaterialInfo(entryName: string): {
    basis: SlotMappingBasis;
    geometryCount: number;
    materialCount: number;
    materials: { name: string; provenance: ReturnType<typeof provenanceFromUserData> }[];
  } | null {
    const tpl = this.templates.get(entryName);
    if (!tpl || tpl.disposed) return null;
    return {
      basis: tpl.slotMap.basis,
      geometryCount: tpl.slotMap.geometryCount,
      materialCount: tpl.slotMap.materialCount,
      materials: tpl.materials.map((m) => ({
        name: m.name,
        provenance: provenanceFromUserData(m.userData),
      })),
    };
  }


  // ------------------------------------------------- material preview (P7-4)

  /** Preview outcome for one item (null when the item is unknown). */
  materialPreviewStatus(id: string): MaterialPreviewStatus | null {
    if (!this.items.has(id)) return null;
    return this.itemPreviewStatuses.get(id) ?? null;
  }

  materialPreviewInfo(): MaterialPreviewInfo {
    let itemsWithMaterials = 0;
    for (const mats of this.itemMaterials.values()) {
      if (mats.length > 0) itemsWithMaterials += 1;
    }
    let loaded = 0;
    let missing = 0;
    let pending = 0;
    for (const state of this.textureStates.values()) {
      if (state === "loaded") loaded += 1;
      else if (state === "missing" || state === "error") missing += 1;
      else if (state === "pending") pending += 1;
    }
    return {
      itemsWithMaterials,
      overrideMaterials: this.overrideMaterials.size,
      previewTextures: this.previewTextures.size,
      texturesLoaded: loaded,
      texturesMissing: missing,
      texturesPending: pending,
    };
  }

  private textureKey(txdEntry: string, textureName: string): string {
    return `${txdEntry.toLowerCase()}|${textureName.toLowerCase()}`;
  }

  /**
   * Starts (once) loading a replacement texture from the app index.
   * Returns the current state; on completion waiting override
   * materials get the texture and affected item statuses refresh.
   * A missing raster is a labelled fallback, never a substitute.
   */
  private ensurePreviewTexture(txdEntry: string, textureName: string): TextureLoadState {
    const key = this.textureKey(txdEntry, textureName);
    const known = this.textureStates.get(key);
    if (known) return known;
    if (!this.loadTexture || typeof Image === "undefined") {
      this.textureStates.set(key, "missing");
      return "missing";
    }
    this.textureStates.set(key, "pending");
    const promise = (async (): Promise<THREE.Texture | null> => {
      try {
        const dataUri = await this.loadTexture!(txdEntry, textureName);
        if (!dataUri) {
          this.textureStates.set(key, "missing");
          return null;
        }
        const image = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error("gambar tekstur gagal dimuat"));
          img.src = dataUri;
        });
        const texture = new THREE.Texture(image);
        // Same orientation/wrap as the GLB's own textures: the converter
        // flips V into glTF space and GLTFLoader uses flipY=false, and
        // GTA UVs tile beyond 0..1.
        texture.flipY = false;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.needsUpdate = true;
        this.previewTextures.set(key, texture);
        this.textureStates.set(key, "loaded");
        return texture;
      } catch {
        this.textureStates.set(key, "error");
        return null;
      }
    })();
    this.texturePromises.set(key, promise);
    void promise.then((texture) => {
      if (texture) {
        for (const material of this.textureWaiters.get(key) ?? []) {
          (material as THREE.MeshStandardMaterial).map = texture;
          material.needsUpdate = true;
        }
      }
      this.textureWaiters.delete(key);
      // Refresh statuses of items whose slots reference this texture.
      for (const [id, mats] of this.itemMaterials) {
        const uses = mats.some(
          (m) =>
            m.kind !== "text" &&
            m.modelId > 0 &&
            this.textureKey(
              m.txdName.toLowerCase().endsWith(".txd")
                ? m.txdName.toLowerCase()
                : `${m.txdName.toLowerCase()}.txd`,
              m.textureName,
            ) === key,
        );
        if (uses) this.applyMaterialPreview(id);
      }
      this.requestRender();
    });
    return "pending";
  }

  /** Canvas texture for a material-text slot (shared by signature). */
  private canvasTextureFor(slot: MaterialSlot, signature: string): THREE.Texture | null {
    const key = `text|${signature}|${slot.slot}`;
    const cached = this.previewTextures.get(key);
    if (cached) return cached;
    if (typeof document === "undefined") return null;
    const dims = materialSizeDims(slot.materialSize ?? 90) ?? { width: 256, height: 128 };
    const canvas = document.createElement("canvas");
    canvas.width = dims.width;
    canvas.height = dims.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const back = argbParts(slot.backColorARGB ?? 0);
    if ((slot.backColorARGB ?? 0) !== 0) {
      ctx.fillStyle = `rgba(${back.r}, ${back.g}, ${back.b}, ${back.opacity})`;
      ctx.fillRect(0, 0, dims.width, dims.height);
    }
    const fontSize = slot.fontSize && slot.fontSize > 0 ? slot.fontSize : 24;
    ctx.font = `${slot.bold ? "bold " : ""}${fontSize}px ${slot.fontFace ?? "Arial"}`;
    ctx.textBaseline = "top";
    const font = argbParts(slot.fontColorARGB ?? 0xffffffff);
    const layout = layoutMaterialText(slot.text ?? "", {
      width: dims.width,
      height: dims.height,
      fontSize,
      textAlignment: slot.textAlignment ?? 0,
      measure: (text) => ctx.measureText(text).width,
    });
    for (const op of layout.ops) {
      ctx.fillStyle =
        op.colorHex !== null
          ? `#${op.colorHex.toString(16).padStart(6, "0")}`
          : `rgba(${font.r}, ${font.g}, ${font.b}, ${font.opacity})`;
      ctx.fillText(op.text, op.x, op.y);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    this.previewTextures.set(key, texture);
    return texture;
  }

  /**
   * Shared override material for (entry, signature, template material).
   * Items with identical slots share one material, so duplicate
   * material objects cost no extra programs/textures.
   */
  private overrideFor(
    entryName: string,
    tpl: Template,
    templateMaterialIndex: number,
    slot: MaterialSlot,
    signature: string,
  ): THREE.Material {
    // Slot is part of the key: two deduped DFF slots can share one
    // template material but need different overrides.
    const key = `${entryName}|${signature}|${templateMaterialIndex}|${slot.slot}`;
    const cached = this.overrideMaterials.get(key);
    if (cached) return cached;
    const base = tpl.materials[templateMaterialIndex] as THREE.MeshStandardMaterial;
    const override = base.clone() as THREE.MeshStandardMaterial;
    override.name = `${base.name} [preview slot ${slot.slot}]`;
    override.userData.gtoeBaseMaterial = base;
    const plan = planSlotPreview(slot, "not-needed");
    if (plan.kind === "alpha") {
      override.transparent = true;
      override.opacity = 0;
      override.depthWrite = false;
    } else if (plan.kind === "text") {
      const texture = this.canvasTextureFor(slot, signature);
      if (texture) override.map = texture;
      override.color.setHex(0xffffff);
      override.opacity = 1;
      override.transparent = argbParts(slot.backColorARGB ?? 0).a < 255;
      override.alphaTest = 0;
    } else {
      if (plan.textureSource) {
        const state = this.ensurePreviewTexture(
          plan.textureSource.txdEntry,
          plan.textureSource.textureName,
        );
        const texKey = this.textureKey(
          plan.textureSource.txdEntry,
          plan.textureSource.textureName,
        );
        const texture = this.previewTextures.get(texKey);
        if (texture) {
          override.map = texture;
        } else if (state === "pending") {
          const waiters = this.textureWaiters.get(texKey) ?? new Set();
          waiters.add(override);
          this.textureWaiters.set(texKey, waiters);
        }
        // missing/error: keep the original map (labelled in status).
      }
      if (plan.tintARGB !== 0) {
        const tint = argbParts(plan.tintARGB);
        override.color.setHex(tint.rgbHex);
        override.opacity = tint.opacity;
        override.transparent = tint.a < 255 || base.transparent;
        if (tint.a < 255) override.alphaTest = 0;
      }
    }
    override.needsUpdate = true;
    this.overrideMaterials.set(key, override);
    // Bound growth from long edit sessions; disposing a material only
    // releases its GPU program, a later render recompiles it.
    if (this.overrideMaterials.size > 512) {
      const oldest = this.overrideMaterials.keys().next().value as string;
      if (oldest !== key) {
        this.overrideMaterials.get(oldest)?.dispose();
        this.overrideMaterials.delete(oldest);
      }
    }
    return override;
  }

  /** Restores template materials on an item clone (no-material state). */
  private restoreBaseMaterials(group: THREE.Group): void {
    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const restore = (m: THREE.Material): THREE.Material =>
        (m.userData?.gtoeBaseMaterial as THREE.Material | undefined) ?? m;
      obj.material = Array.isArray(obj.material)
        ? obj.material.map(restore)
        : restore(obj.material);
    });
  }

  /**
   * Applies the material preview for one item from its recorded slots.
   * No slots (or invalid slots) restore the exact template materials,
   * so a material-free object renders identically to before P7-4.
   * Unmapped slots change nothing and are labelled in the status.
   */
  private setPreviewStatus(status: MaterialPreviewStatus): void {
    const previous = this.itemPreviewStatuses.get(status.itemId);
    this.itemPreviewStatuses.set(status.itemId, status);
    // Notify only on an actual change: bulk plain syncs (addMany,
    // full undo sync) must not refresh the inspector per item.
    if (JSON.stringify(previous) !== JSON.stringify(status)) {
      this.events.onMaterialPreviewChange?.(status.itemId);
    }
  }

  applyMaterialPreview(id: string): void {
    const group = this.items.get(id);
    if (!group) return;
    const entryName = group.userData.entryName as string;
    const materials = this.itemMaterials.get(id) ?? [];
    const signature = materialsSignature(materials);
    const tpl = group.userData.template as Template | null;
    if (materials.length === 0) {
      const previous = this.itemPreviewStatuses.get(id);
      if (
        previous &&
        previous.signature === signature &&
        previous.templateLoaded === Boolean(tpl) &&
        previous.slots.length === 0
      ) {
        return; // already plain; bulk syncs stay cheap
      }
      this.restoreBaseMaterials(group);
      this.setPreviewStatus({
        itemId: id,
        entryName,
        signature,
        templateLoaded: Boolean(tpl),
        mappingBasis: tpl?.slotMap.basis ?? null,
        geometryCount: tpl?.slotMap.geometryCount ?? 0,
        materialCount: tpl?.slotMap.materialCount ?? 0,
        slots: [],
      });
      return;
    }
    if (!tpl || tpl.disposed) {
      this.setPreviewStatus({
        itemId: id,
        entryName,
        signature,
        templateLoaded: false,
        mappingBasis: null,
        geometryCount: 0,
        materialCount: 0,
        slots: materials.map((m) => ({
          slot: m.slot,
          kind: m.kind === "text" ? "text" : "texture",
          basis: "unmapped" as SlotMappingBasis,
          note: "template GLB belum termuat — preview menunggu",
          status: `slot ${m.slot}: menunggu template`,
          applied: false,
        })),
      });
      return;
    }
    const errors = validateMaterials(materials);
    if (errors.length > 0) {
      this.restoreBaseMaterials(group);
      this.setPreviewStatus({
        itemId: id,
        entryName,
        signature,
        templateLoaded: true,
        mappingBasis: tpl.slotMap.basis,
        geometryCount: tpl.slotMap.geometryCount,
        materialCount: tpl.slotMap.materialCount,
        slots: materials.map((m) => ({
          slot: m.slot,
          kind: m.kind === "text" ? "text" : "texture",
          basis: "unmapped" as SlotMappingBasis,
          note: `material tidak valid: ${errors[0]}`,
          status: `slot ${m.slot}: tidak diterapkan (material tidak valid)`,
          applied: false,
        })),
      });
      return;
    }
    const overrides = new Map<number, { material: THREE.Material; slot: number }>();
    const slotStatuses: MaterialPreviewSlotStatus[] = [];
    for (const slot of materials) {
      const mapping = mapSlot(tpl.slotMap, slot.slot);
      const plan0 = planSlotPreview(slot, "not-needed");
      const textureState = plan0.textureSource
        ? this.ensurePreviewTexture(
            plan0.textureSource.txdEntry,
            plan0.textureSource.textureName,
          )
        : "not-needed";
      const plan = planSlotPreview(slot, textureState);
      let note = mapping.note;
      let applied = false;
      for (const templateMaterialIndex of mapping.templateMaterials) {
        const previous = overrides.get(templateMaterialIndex);
        if (previous && previous.slot !== slot.slot) {
          note +=
            `; slot ${previous.slot} dan ${slot.slot} berbagi material mesh yang sama ` +
            `(dedup tekstur sama di converter) — preview menampilkan slot ${slot.slot}`;
        }
        overrides.set(templateMaterialIndex, {
          material: this.overrideFor(entryName, tpl, templateMaterialIndex, slot, signature),
          slot: slot.slot,
        });
        applied = true;
      }
      slotStatuses.push({
        slot: slot.slot,
        kind: plan.kind,
        basis: mapping.basis,
        note,
        status: plan.status,
        applied,
      });
    }
    if (group.children.length > 0) {
      const indexByMaterial = new Map(tpl.materials.map((m, i) => [m, i]));
      group.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const swap = (m: THREE.Material): THREE.Material => {
          const base =
            (m.userData?.gtoeBaseMaterial as THREE.Material | undefined) ?? m;
          const index = indexByMaterial.get(base);
          if (index === undefined) return m;
          return overrides.get(index)?.material ?? base;
        };
        obj.material = Array.isArray(obj.material)
          ? obj.material.map(swap)
          : swap(obj.material);
      });
    }
    this.setPreviewStatus({
      itemId: id,
      entryName,
      signature,
      templateLoaded: true,
      mappingBasis: tpl.slotMap.basis,
      geometryCount: tpl.slotMap.geometryCount,
      materialCount: tpl.slotMap.materialCount,
      slots: slotStatuses,
    });
  }

  // ------------------------------------------------------------- gizmo drag

  private beginDrag(): void {
    const ids = this.selection.filter((id) => this.items.has(id) && !this.isLocked(id));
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
    this.updateGridFollow();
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
      this.updateGridFollow();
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

  /** Full camera state in GTA coordinates (P9-6 bookmarks). */
  cameraStateGta(): { camera: GtaVec3; target: GtaVec3 } {
    const c = this.camera.position;
    const cam = threeToGtaPosition([c.x, c.y, c.z]);
    return {
      camera: [round6(cam[0]), round6(cam[1]), round6(cam[2])],
      target: this.viewTargetGta(),
    };
  }

  /**
   * Restores a bookmarked camera state exactly (P9-6): camera
   * position and orbit target in GTA coordinates. Near/far follow
   * the camera distance so far bookmarks stay visible.
   */
  setCameraStateGta(camera: GtaVec3, target: GtaVec3): void {
    const camThree = gtaToThreePosition(camera);
    const targetThree = gtaToThreePosition(target);
    this.orbit.target.set(targetThree[0], targetThree[1], targetThree[2]);
    this.camera.position.set(camThree[0], camThree[1], camThree[2]);
    const distance = this.camera.position.distanceTo(this.orbit.target);
    this.camera.near = Math.max(distance * 0.001, 0.05);
    this.camera.far = Math.max(distance * 200, 5000);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.orbit.target);
    this.orbit.update();
    this.updateGridFollow();
    this.requestRender();
  }

  /**
   * Jump-to-coordinate (P9-6): moves the orbit target to the GTA
   * point, keeping the current camera offset (direction + distance)
   * so the view angle does not change.
   */
  jumpToGta(point: GtaVec3): { camera: GtaVec3; target: GtaVec3 } {
    const offset = this.camera.position.clone().sub(this.orbit.target);
    if (offset.lengthSq() < 0.01) offset.set(26, 20, 30);
    const targetThree = gtaToThreePosition(point);
    this.orbit.target.set(targetThree[0], targetThree[1], targetThree[2]);
    this.camera.position.copy(this.orbit.target).add(offset);
    const distance = offset.length();
    this.camera.near = Math.max(distance * 0.001, 0.05);
    this.camera.far = Math.max(distance * 200, 5000);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.orbit.target);
    this.orbit.update();
    this.updateGridFollow();
    this.requestRender();
    return this.cameraStateGta();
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
    this.renderer.domElement.removeEventListener("pointermove", this.onPointerMove);
    this.renderer.domElement.removeEventListener("pointerleave", this.onPointerLeave);
    this.placementToken += 1;
    this.clearPlacementGhost();
    this.placementEntry = null;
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
    for (const material of this.overrideMaterials.values()) material.dispose();
    this.overrideMaterials.clear();
    for (const texture of this.previewTextures.values()) texture.dispose();
    this.previewTextures.clear();
    this.textureStates.clear();
    this.texturePromises.clear();
    this.textureWaiters.clear();
    this.itemMaterials.clear();
    this.itemPreviewStatuses.clear();
    this.instancedItemIds.clear();
    this.items.clear();
    this.entryCounts.clear();
    this.plainEntryCounts.clear();
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.axes.geometry.dispose();
    (this.axes.material as THREE.Material).dispose();
    this.orbit.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
