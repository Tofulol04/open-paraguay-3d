// Pure navigation helpers for walk mode. The bindings follow D5 Render's Fly/Walk
// scheme (https://docs.d5render.com/user-guide/view/navigation).

export const SPEED_SCALE_MIN = 0.25;
export const SPEED_SCALE_MAX = 4;

const SPRINT_MULT = 4;
const SPRINT_SLOW_MULT = 2;
const SLOW_MULT = 0.35;
/** Longest step tested at once, so fast movement cannot tunnel through walls. */
const MAX_SUBSTEP_M = 0.25;
/** Deflections tried, in order, when the straight path is blocked. */
const SLIDE_ANGLES_DEG = [15, 30, 45, 60, 75, 85];

const HELD_CODES = new Set([
  "KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "KeyR", "KeyF",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "ShiftLeft", "ShiftRight", "Space",
]);

export function isNavigationCode(code: string): boolean {
  return HELD_CODES.has(code);
}

export type NavigationInput = {
  forward: number;
  strafe: number;
  turn: number;
  rise: number;
  tilt: number;
  speedMult: number;
};

/** Positive values mean forward, right, turn right, up and look up. */
export function readNavigationInput(codes: ReadonlySet<string>): NavigationInput {
  const on = (...list: string[]) => (list.some((c) => codes.has(c)) ? 1 : 0);
  const fast = on("ShiftLeft", "ShiftRight") === 1;
  const slow = codes.has("Space");
  return {
    forward: on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown"),
    strafe: on("KeyD") - on("KeyA"),
    turn: on("ArrowRight") - on("ArrowLeft"),
    rise: on("KeyQ") - on("KeyE"),
    tilt: on("KeyR") - on("KeyF"),
    speedMult: fast ? (slow ? SPRINT_SLOW_MULT : SPRINT_MULT) : slow ? SLOW_MULT : 1,
  };
}

/** Wheel up (negative delta) speeds up, one notch being about 15%. */
export function speedScaleFromWheel(current: number, deltaY: number): number {
  const d = Math.max(-120, Math.min(120, deltaY));
  return Math.max(SPEED_SCALE_MIN, Math.min(SPEED_SCALE_MAX, current * Math.exp(-d * 0.0014)));
}

/**
 * Moves from (x, z) by (dx, dz), sliding along walls at any orientation. Someone who
 * is already inside a footprint may move freely, so they can always walk back out.
 */
export function slideMove(
  x: number,
  z: number,
  dx: number,
  dz: number,
  blocked: (x: number, z: number) => boolean
): { x: number; z: number; blocked: boolean } {
  const dist = Math.hypot(dx, dz);
  if (dist === 0) return { x, z, blocked: false };
  if (blocked(x, z)) return { x: x + dx, z: z + dz, blocked: false };

  const steps = Math.ceil(dist / MAX_SUBSTEP_M);
  const sx = dx / steps;
  const sz = dz / steps;
  let side = 1;
  for (let i = 0; i < steps; i++) {
    if (!blocked(x + sx, z + sz)) {
      x += sx;
      z += sz;
      continue;
    }
    let moved = false;
    for (const deg of SLIDE_ANGLES_DEG) {
      for (const s of [side, -side]) {
        const a = (deg * Math.PI * s) / 180;
        const c = Math.cos(a);
        const n = Math.sin(a);
        const nx = x + (sx * c - sz * n) * c;
        const nz = z + (sx * n + sz * c) * c;
        if (blocked(nx, nz)) continue;
        x = nx;
        z = nz;
        side = s;
        moved = true;
        break;
      }
      if (moved) break;
    }
    if (!moved) return { x, z, blocked: true };
  }
  return { x, z, blocked: false };
}
