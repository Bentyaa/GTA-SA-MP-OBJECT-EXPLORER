// Phase 15 interior preview: room bound boxes, portal quads,
// entity/door markers, collision bound boxes. Data only from the
// reconstructed MLO report; nothing is invented. GTA V Z-up ->
// Three Y-up (x, z, -y), same mapping as the GTA V preview.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  roomVisible, type InteriorViewState, type MloInteriorReport, type Vec3,
} from "../lib/interior";

export interface MloPreviewStats {
  roomBoxes: number; portalQuads: number; entityMarkers: number;
  doorMarkers: number; collisionBoxes: number;
}

const ROOM_COLORS = [0x4da3ff, 0x7dd87d, 0xffd24d, 0xc792ea, 0x4dd0d8, 0xff9f6b];

function v3(p: Vec3): THREE.Vector3 {
  return new THREE.Vector3(p[0], p[2], -p[1]);
}

export class MloPreview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private group = new THREE.Group();
  private resizeObserver: ResizeObserver;
  private disposed = false;
  stats: MloPreviewStats = {
    roomBoxes: 0, portalQuads: 0, entityMarkers: 0, doorMarkers: 0, collisionBoxes: 0,
  };

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    this.scene.background = new THREE.Color(0x232323);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.01, 10000);
    this.camera.position.set(12, 9, 12);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x333333, 1.1));
    this.scene.add(new THREE.GridHelper(20, 20, 0x555555, 0x3a3a3a));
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

  private clearGroup(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
  }

  private box(min: Vec3, max: Vec3, color: number, opacity: number): void {
    const a = v3(min);
    const b = v3(max);
    const size = new THREE.Vector3(
      Math.max(0.01, Math.abs(b.x - a.x)),
      Math.max(0.01, Math.abs(b.y - a.y)),
      Math.max(0.01, Math.abs(b.z - a.z)),
    );
    const center = a.clone().add(b).multiplyScalar(0.5);
    const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity }),
    );
    edges.position.copy(center);
    this.group.add(edges);
    geo.dispose();
  }

  show(report: MloInteriorReport | null, state: InteriorViewState): MloPreviewStats {
    this.clearGroup();
    this.stats = { roomBoxes: 0, portalQuads: 0, entityMarkers: 0, doorMarkers: 0, collisionBoxes: 0 };
    if (!report) { this.render(); return this.stats; }
    const arch = report.archetype;
    const fit = new THREE.Box3();
    for (const room of arch.rooms) {
      if (!roomVisible(state, room.index) || !room.bb_min || !room.bb_max) continue;
      const selected = state.selected === `room:${room.index}`;
      this.box(room.bb_min, room.bb_max,
        selected ? 0xe87d0d : ROOM_COLORS[room.index % ROOM_COLORS.length],
        selected ? 1 : 0.75);
      this.stats.roomBoxes += 1;
      fit.expandByPoint(v3(room.bb_min));
      fit.expandByPoint(v3(room.bb_max));
    }
    if (state.showPortals) {
      for (const portal of arch.portals) {
        if (portal.corners.length !== 4) continue;
        const touchesVisible =
          (portal.room_from !== null && roomVisible(state, portal.room_from)) ||
          (portal.room_to !== null && roomVisible(state, portal.room_to));
        if (!touchesVisible && state.isolatedRoom !== null) continue;
        const pts = portal.corners.map(v3);
        const geo = new THREE.BufferGeometry();
        const pos = new Float32Array([
          ...pts[0].toArray(), ...pts[1].toArray(), ...pts[2].toArray(),
          ...pts[0].toArray(), ...pts[2].toArray(), ...pts[3].toArray(),
        ]);
        geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        geo.computeVertexNormals();
        const selected = state.selected === `portal:${portal.index}`;
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
          color: selected ? 0xe87d0d : 0xff6b6b,
          transparent: true, opacity: 0.45, side: THREE.DoubleSide,
        }));
        this.group.add(mesh);
        this.stats.portalQuads += 1;
      }
    }
    if (state.showEntities || state.showDoors) {
      for (const e of arch.entities) {
        if (!e.position) continue;
        const isDoor = Boolean(e.door);
        if (isDoor && !state.showDoors) continue;
        if (!isDoor && !state.showEntities) continue;
        if (e.room_index !== null && !roomVisible(state, e.room_index)) continue;
        const selected = state.selected === `entity:${e.index}`;
        const marker = new THREE.Mesh(
          new THREE.SphereGeometry(isDoor ? 0.18 : 0.12, 10, 8),
          new THREE.MeshBasicMaterial({
            color: selected ? 0xe87d0d : isDoor ? 0xffd24d : 0xf2f2f2,
          }),
        );
        marker.position.copy(v3(e.position));
        this.group.add(marker);
        if (isDoor) this.stats.doorMarkers += 1;
        else this.stats.entityMarkers += 1;
      }
    }
    if (state.showCollision) {
      for (const ref of report.collision.refs) {
        if (ref.source === "room_bounds") continue; // already room boxes
        if (!ref.bb_min || !ref.bb_max) continue;
        if (ref.room_index !== null && !roomVisible(state, ref.room_index)) continue;
        this.box(ref.bb_min, ref.bb_max, 0x9be15d, 0.5);
        this.stats.collisionBoxes += 1;
      }
    }
    if (!fit.isEmpty()) {
      const center = fit.getCenter(new THREE.Vector3());
      const size = fit.getSize(new THREE.Vector3()).length();
      this.controls.target.copy(center);
      this.camera.position.set(center.x + size * 0.7, center.y + size * 0.55, center.z + size * 0.7);
    }
    this.render();
    return this.stats;
  }

  dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.clearGroup();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
