// P12-4 viewport navigation math — pure, dependency-free, headless
// tested (scripts/test-navigation.mjs). Studio3D owns Three.js wiring;
// OrbitControls owns the gestures (middle orbit, Shift+middle pan,
// right-drag pan, wheel zoom). This module only decides distances,
// clip planes, and scale conversions so they are provable without a
// renderer and identical for perspective/orthographic transitions.

export const NAV_MIN_DISTANCE = 0.2;
/** GTA map spans ~6 km; 20 km lets frame-all on a whole-map scene
 *  finish without OrbitControls clamping the fitted distance. */
export const NAV_MAX_DISTANCE = 20000;
export const NAV_DEFAULT_FOV_DEG = 50;
/** Grid fade reaches 15 km (viewport.ts); far must cover it. */
export const NAV_GRID_REACH = 15000;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function clampNavDistance(distance: number): number {
  return Math.min(
    NAV_MAX_DISTANCE,
    Math.max(NAV_MIN_DISTANCE, finiteOr(distance, NAV_MIN_DISTANCE)),
  );
}

/** Bounding-sphere radius of an AABB size vector. */
export function boundsRadius(size: readonly [number, number, number]): number {
  const [x, y, z] = size.map((v) => Math.abs(finiteOr(v, 0)));
  return Math.max(Math.hypot(x, y, z) / 2, 0.5);
}

/**
 * Distance at which a bounding sphere fits the viewport. The limiting
 * FOV is the smaller of vertical/horizontal, so a narrow viewport
 * (panels open) no longer crops the framed object left/right — the
 * pre-P12-4 fit used vertical FOV only.
 */
export function fitDistance(
  radius: number,
  fovDeg: number = NAV_DEFAULT_FOV_DEG,
  aspect: number = 1,
  margin: number = 1.2,
): number {
  const r = Math.max(finiteOr(radius, 0.5), 0.01);
  const fov = Math.min(Math.max(finiteOr(fovDeg, NAV_DEFAULT_FOV_DEG), 5), 120);
  const a = Math.min(Math.max(finiteOr(aspect, 1), 0.1), 10);
  const vHalf = (fov * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * a);
  const limiting = Math.min(vHalf, hHalf);
  return clampNavDistance((r / Math.sin(limiting)) * Math.max(margin, 1));
}

export interface ClipPlanes {
  near: number;
  far: number;
}

/**
 * Clip planes from camera distance (+ framed scene radius when known).
 * Pre-P12-4 far was distance*200 (1.8 M at max zoom-out), which wastes
 * depth precision and invites z-fighting; far now covers the scene
 * plus the grid reach and nothing more. Near scales with distance but
 * never exceeds a quarter of it, so close inspection is not clipped.
 */
export function clipPlanes(distance: number, sceneRadius: number = 0): ClipPlanes {
  const d = clampNavDistance(distance);
  const r = Math.max(finiteOr(sceneRadius, 0), 0);
  const near = Math.min(Math.max(0.02, d * 0.002), d * 0.25);
  const far = Math.min(
    80000,
    Math.max(5000, d + r + 1000, d + NAV_GRID_REACH),
  );
  return { near, far: Math.max(far, near * 10) };
}

/** Visible world height at the orbit target for a perspective camera. */
export function orthoHeightForDistance(
  distance: number,
  fovDeg: number = NAV_DEFAULT_FOV_DEG,
): number {
  const d = clampNavDistance(distance);
  const fov = Math.min(Math.max(finiteOr(fovDeg, NAV_DEFAULT_FOV_DEG), 5), 120);
  return 2 * d * Math.tan((fov * Math.PI) / 360);
}

/** Inverse of orthoHeightForDistance (ortho -> perspective return). */
export function distanceForOrthoHeight(
  height: number,
  fovDeg: number = NAV_DEFAULT_FOV_DEG,
): number {
  const h = Math.max(finiteOr(height, 1), 0.01);
  const fov = Math.min(Math.max(finiteOr(fovDeg, NAV_DEFAULT_FOV_DEG), 5), 120);
  return clampNavDistance(h / (2 * Math.tan((fov * Math.PI) / 360)));
}

/** Effective visible height of an ortho camera (frustum / zoom). */
export function effectiveOrthoHeight(frustumHeight: number, zoom: number): number {
  const h = Math.max(finiteOr(frustumHeight, 1), 0.01);
  const z = Math.min(Math.max(finiteOr(zoom, 1), 0.001), 1000);
  return h / z;
}

/**
 * World units per screen pixel at the orbit target — pan speed is
 * proportional to this, so panning feels identical zoomed in on one
 * object or out over the whole map (OrbitControls scales its pan by
 * distance/frustum internally; this exposes the same quantity for
 * validation and status reporting).
 */
export function panWorldPerPixel(opts: {
  distance: number;
  viewportHeightPx: number;
  fovDeg?: number;
  orthoHeight?: number | null;
}): number {
  const px = Math.max(finiteOr(opts.viewportHeightPx, 1), 1);
  const visible =
    opts.orthoHeight != null
      ? Math.max(finiteOr(opts.orthoHeight, 1), 0.01)
      : orthoHeightForDistance(opts.distance, opts.fovDeg);
  return visible / px;
}

/** Wheel zoom multiplier for a deltaY (exponential = proportional). */
export function zoomFactorForWheel(deltaY: number, zoomSpeed: number = 1): number {
  const dy = finiteOr(deltaY, 0);
  const speed = Math.min(Math.max(finiteOr(zoomSpeed, 1), 0.1), 4);
  return Math.exp((dy / 100) * 0.1 * speed);
}

/**
 * Frame direction: keep the user's current viewing direction (focus /
 * frame-all must not snap the camera to a fixed iso angle); fall back
 * to iso only when the current offset is degenerate.
 */
export function frameDirection(
  offset: readonly [number, number, number],
): [number, number, number] {
  const [x, y, z] = offset.map((v) => finiteOr(v, 0));
  const len = Math.hypot(x, y, z);
  if (len < 0.01) {
    const iso: [number, number, number] = [1, 0.8, 1];
    const il = Math.hypot(...iso);
    return [iso[0] / il, iso[1] / il, iso[2] / il];
  }
  return [x / len, y / len, z / len];
}
