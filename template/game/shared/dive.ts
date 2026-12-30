/** Camera flight from a map view straight above down to a spot in the street. Angles in radians, distances in metres. */
export interface DivePlan {
  /** Middle of the map view and the height from which the camera sees the same area. */
  from: { x: number; y: number; height: number };
  to: { x: number; y: number; eye: number };
  /** Direction of the street, along which the camera comes in, and the final direction to look in. */
  along: number; facing: number;
}
export interface Pose { x: number; y: number; height: number; yaw: number; pitch: number; fov: number }

export const DIVE_SECONDS = 3.6;
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const turn = (a: number, b: number, t: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** Pose at time t, from 0 to 1. */
export function divePose(p: DivePlan, t: number): Pose {
  // Shrinking the height by equal factors makes the zoom look steady.
  const fall = smooth(0, 0.9, t), above = (p.from.height - p.to.eye) * (Math.pow(0.004, fall) - 0.004 * fall) * (1 - smooth(0.82, 0.95, t));
  const slide = smooth(0, 0.45, t), yaw = turn(turn(0, p.along, smooth(0.05, 0.5, t)), p.facing, smooth(0.8, 1, t));
  // Start looking straight down, then come in at an angle along the street.
  const back = above * 1.25 * smooth(0.12, 0.6, t), comeIn = turn(0, p.along, smooth(0.05, 0.5, t));
  const x = p.from.x + (p.to.x - p.from.x) * slide + Math.sin(comeIn) * back, y = p.from.y + (p.to.y - p.from.y) * slide - Math.cos(comeIn) * back;
  const down = -Math.atan2(above, back + 1e-6);
  return { x, y, height: p.to.eye + above, yaw, pitch: down * (1 - smooth(0.6, 0.96, t)), fov: 70 + 16 * Math.sin(Math.PI * smooth(0.15, 0.95, t)) };
}

/** Height from which a camera with this vertical field of view sees `metres` from top to bottom. */
export const heightFor = (metres: number, fovDegrees = 70) => metres / 2 / Math.tan((fovDegrees * Math.PI) / 360);
