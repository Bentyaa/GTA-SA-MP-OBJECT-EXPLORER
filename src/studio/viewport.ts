// Mapping Studio viewport rules (grid tanpa ujung + tombol mouse),
// pure and dependency-free so they are unit tested headless
// (scripts/test-viewport.mjs). Studio3D owns the Three.js wiring.
//
// Diagnosis konteks (saran Bent 2026-12-28): klik kanan sebenarnya
// sudah PAN di OrbitControls, tetapi grid lama adalah GridHelper
// berukuran tetap (default 100) yang pusatnya mengikuti target kamera
// (P9-6 grid follow). Saat pan, kamera+target bergerak dan petak grid
// ikut berpindah bersama target, sehingga grid tampak diam di layar
// dan bangunan tampak bergeser di atas grid — terbaca sebagai
// "bangunan ikut kegeser". screenSpacePanning bawaan OrbitControls
// (true) juga membuat pan vertikal menggeser target naik/turun,
// bukan menyusuri tanah. Perbaikannya: pan menyusuri bidang tanah
// (screenSpacePanning=false), konfigurasi tombol dinyatakan eksplisit,
// dan grid digambar dari koordinat dunia (shader) sehingga garis grid
// bergerak bersama dunia saat pan, memudar di kejauhan tanpa tepi
// petak yang terlihat.
//
// Coordinates are GTA space (X east, Y north, Z up) everywhere here.

import { gridFollowCenter, type Vec3 } from "./environment";

export type OrbitMouseAction = "rotate" | "dolly" | "pan" | "none";

export interface OrbitMouseButtons {
  LEFT: OrbitMouseAction;
  MIDDLE: OrbitMouseAction;
  RIGHT: OrbitMouseAction;
}

/**
 * Tombol mouse viewport. Normal ala Blender (B3): kiri memutar
 * kamera, tengah memutar kamera (Shift+tengah pan — perilaku bawaan
 * OrbitControls untuk tombol ROTATE), kanan pan kamera, roda mouse
 * zoom. Mode letak/box/circle/ukur: kiri dimatikan agar klik bisa
 * meletakkan/memilih/mengukur, pan kanan + orbit tengah tetap.
 * Tidak ada tombol yang
 * mengikat drag objek — objek hanya bergerak lewat gizmo klik kiri
 * pada handle (TransformControls sendiri menolak button !== 0).
 */
export function orbitMouseButtons(
  placing: boolean,
  boxSelecting = false,
  measuring = false,
  circleSelecting = false,
): OrbitMouseButtons {
  // Mode letak (P9-5), box select (P10-3), circle select (B3), dan
  // ukur (P10-12) sama-sama mengambil klik kiri untuk dirinya; pan
  // kanan + orbit tengah (Shift+tengah pan) tetap.
  return placing || boxSelecting || measuring || circleSelecting
    ? { LEFT: "none", MIDDLE: "rotate", RIGHT: "pan" }
    : { LEFT: "rotate", MIDDLE: "rotate", RIGHT: "pan" };
}

/** Pan menyusuri bidang tanah, bukan naik/turun mengikuti layar. */
export const ORBIT_SCREEN_SPACE_PANNING = false;

export interface EndlessGridLayout {
  /** Pusat bidang grid dalam GTA X/Y (target ter-snap, atau origin). */
  center: [number, number];
  /** Pusat fade dalam GTA X/Y: selalu target kamera. */
  fadeCenter: [number, number];
  /** Jarak dari fadeCenter tempat garis mulai memudar. */
  fadeStart: number;
  /** Jarak dari fadeCenter tempat garis hilang sepenuhnya. */
  fadeEnd: number;
  /** Sisi bidang grid (persegi) yang digambar. */
  extent: number;
  /** Langkah garis minor yang dihormati shader. */
  step: number;
}

/** Batas jujur implementasi: bidang besar + fade, bukan tak hingga. */
export const GRID_FADE_END_MAX = 15000;
export const GRID_FADE_END_MIN = 240;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Layout grid tanpa ujung. Garis digambar shader dari koordinat dunia
 * pada kelipatan `step`, jadi pusat bidang hanya menentukan cakupan,
 * bukan posisi garis. Fade berpusat di target kamera dan membesar
 * mengikuti jarak kamera (zoom out = grid terlihat lebih jauh), dengan
 * `gridSize` preferensi sebagai jangkauan minimum. Bidang selalu cukup
 * besar menutupi lingkaran fade penuh, termasuk saat follow mati
 * (pusat bidang di origin, fade tetap di target) — jadi follow off
 * tidak lagi memotong grid di tepi petak; yang berubah hanya pusat
 * bidangnya, garis tetap terkunci koordinat dunia.
 */
export function endlessGridLayout(opts: {
  follow: boolean;
  target: Vec3;
  cameraDistance: number;
  step: number;
  gridSize: number;
}): EndlessGridLayout {
  const step = Math.max(0.1, finiteOr(opts.step, 1));
  const gridSize = Math.max(1, finiteOr(opts.gridSize, 100));
  const distance = Math.max(0, finiteOr(opts.cameraDistance, 40));
  const fadeEnd = Math.min(
    GRID_FADE_END_MAX,
    Math.max(GRID_FADE_END_MIN, gridSize * 2, distance * 6),
  );
  const fadeStart = fadeEnd * 0.55;
  const fadeCenter: [number, number] = [
    finiteOr(opts.target[0], 0),
    finiteOr(opts.target[1], 0),
  ];
  const center: [number, number] = opts.follow
    ? gridFollowCenter(opts.target, step)
    : [0, 0];
  const centerToFade = Math.hypot(
    fadeCenter[0] - center[0],
    fadeCenter[1] - center[1],
  );
  const extent = 2 * (centerToFade + fadeEnd);
  return { center, fadeCenter, fadeStart, fadeEnd, extent, step };
}

/** Faktor fade grid pada jarak tertentu: 1 penuh, 0 hilang. */
export function gridFadeFactor(
  distance: number,
  fadeStart: number,
  fadeEnd: number,
): number {
  if (!Number.isFinite(distance)) return 0;
  if (fadeEnd <= fadeStart) return distance <= fadeStart ? 1 : 0;
  if (distance <= fadeStart) return 1;
  if (distance >= fadeEnd) return 0;
  const t = (distance - fadeStart) / (fadeEnd - fadeStart);
  // Smoothstep, sama seperti smoothstep() di shader.
  return 1 - t * t * (3 - 2 * t);
}
