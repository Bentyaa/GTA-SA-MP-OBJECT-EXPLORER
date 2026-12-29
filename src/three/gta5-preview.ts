// GTA V drawable preview (P13-5). Geometry comes only from a real
// CW-XML deep parse; binary RSC7 resources never reach this module.
// GTA V is Z-up, Three is Y-up: position (x, y, z) -> (x, z, -y),
// the same axis mapping the GTA SA studio uses. Materials are shown
// as flat colours keyed by shader index (texture pixels are not
// decoded in Phase 13; texture names are listed in the inspector).

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export interface Gta5PreviewGeometry {
  positions: number[][];
  normals: number[][];
  colours0: number[][];
  indices: number[];
  shaderIndex: number | null;
}

export interface Gta5PreviewStats {
  meshes: number;
  vertices: number;
  triangles: number;
  bounds: { min: number[]; max: number[] } | null;
}

const PALETTE = [0xe87d0d, 0x4da3ff, 0x7dd87d, 0xffd24d, 0xc792ea, 0xff6b6b, 0x4dd0d8, 0xf2f2f2];

export class Gta5Preview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private group = new THREE.Group();
  private resizeObserver: ResizeObserver;
  private disposed = false;
  stats: Gta5PreviewStats = { meshes: 0, vertices: 0, triangles: 0, bounds: null };

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color(0x232323);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.01, 10000);
    this.camera.position.set(4, 3, 4);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x333333, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(5, 10, 5);
    this.scene.add(sun);
    this.scene.add(new THREE.GridHelper(10, 10, 0x555555, 0x3a3a3a));
    this.scene.add(this.group);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.controls.addEventListener("change", () => this.render());
    this.resize();
  }

  private resize(): void {
    const w = Math.max(1, this.host.clientWidth);
    const h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  private render(): void {
    if (!this.disposed) this.renderer.render(this.scene, this.camera);
  }

  /** Replace preview content; empty list clears to the grid only. */
  show(geometries: Gta5PreviewGeometry[], boundsMin: number[] | null, boundsMax: number[] | null): Gta5PreviewStats {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    let vertices = 0;
    let triangles = 0;
    const box = new THREE.Box3();
    for (const geo of geometries) {
      if (geo.positions.length === 0 || geo.indices.length === 0) continue;
      const buffer = new THREE.BufferGeometry();
      const pos = new Float32Array(geo.positions.length * 3);
      geo.positions.forEach((p, i) => {
        pos[i * 3] = p[0];
        pos[i * 3 + 1] = p[2];
        pos[i * 3 + 2] = -p[1];
      });
      buffer.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      if (geo.normals.length === geo.positions.length) {
        const nor = new Float32Array(geo.normals.length * 3);
        geo.normals.forEach((n, i) => {
          nor[i * 3] = n[0];
          nor[i * 3 + 1] = n[2];
          nor[i * 3 + 2] = -n[1];
        });
        buffer.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      }
      const hasColours = geo.colours0.length === geo.positions.length;
      if (hasColours) {
        const col = new Float32Array(geo.colours0.length * 3);
        geo.colours0.forEach((c, i) => {
          col[i * 3] = (c[0] ?? 255) / 255;
          col[i * 3 + 1] = (c[1] ?? 255) / 255;
          col[i * 3 + 2] = (c[2] ?? 255) / 255;
        });
        buffer.setAttribute("color", new THREE.BufferAttribute(col, 3));
      }
      buffer.setIndex(geo.indices);
      if (!buffer.getAttribute("normal")) buffer.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        color: PALETTE[Math.abs(geo.shaderIndex ?? 0) % PALETTE.length],
        vertexColors: hasColours,
        side: THREE.DoubleSide,
        flatShading: false,
      });
      const mesh = new THREE.Mesh(buffer, material);
      this.group.add(mesh);
      buffer.computeBoundingBox();
      if (buffer.boundingBox) box.union(buffer.boundingBox);
      vertices += geo.positions.length;
      triangles += Math.floor(geo.indices.length / 3);
    }
    let bounds: Gta5PreviewStats["bounds"] = null;
    if (boundsMin && boundsMax) {
      const min = new THREE.Vector3(boundsMin[0], boundsMin[2], -boundsMax[1]);
      const max = new THREE.Vector3(boundsMax[0], boundsMax[2], -boundsMin[1]);
      const helper = new THREE.Box3Helper(new THREE.Box3(min, max), 0xe87d0d);
      this.group.add(helper);
      bounds = { min: boundsMin, max: boundsMax };
      box.union(new THREE.Box3(min, max));
    }
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3()).length() || 1;
      this.controls.target.copy(center);
      this.camera.position.copy(center).add(new THREE.Vector3(size, size * 0.7, size));
      this.camera.near = Math.max(0.001, size / 1000);
      this.camera.far = size * 100;
      this.camera.updateProjectionMatrix();
    }
    this.stats = {
      meshes: geometries.filter((g) => g.positions.length > 0).length,
      vertices,
      triangles,
      bounds,
    };
    this.render();
    return this.stats;
  }

  dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.show([], null, null);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
