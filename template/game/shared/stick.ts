/** Thumb stick feel, kept free of browser code so it can be tested. */
export interface Caps { walk: number; run: number; /** Set while riding. */ bike?: number }

const DEAD = 0.1, WALK_FROM = 0.35, WALK_TO = 0.55;

/**
 * Speed for a push between 0 and 1. On foot it rises to the walking cap, holds
 * there for a stretch so blending in is easy, then rises to the running cap.
 */
export function stickSpeed(push: number, caps: Caps): number {
  const p = Math.min(1, push);
  if (p <= DEAD) return 0;
  if (caps.bike) return (caps.bike * (p - DEAD)) / (1 - DEAD);
  if (p < WALK_FROM) return (caps.walk * (p - DEAD)) / (WALK_FROM - DEAD);
  if (p <= WALK_TO) return caps.walk;
  return caps.walk + ((caps.run - caps.walk) * (p - WALK_TO)) / (1 - WALK_TO);
}

/** How fast the view turns (radians per second, positive is left) for a sideways push. */
export function stickTurn(x: number): number {
  const side = Math.max(0, Math.abs(x) - 0.15) / 0.85;
  return -Math.sign(x) * side ** 1.4 * 2.6;
}

/**
 * Where a target sits on a round map that has the player's heading at the top.
 * Offsets are metres east and north. Targets out of reach are pinned to the rim.
 */
export function onRadar(east: number, north: number, yaw: number, pxPerMetre: number, rim: number) {
  const x = (east * Math.cos(yaw) + north * Math.sin(yaw)) * pxPerMetre;
  const y = (east * Math.sin(yaw) - north * Math.cos(yaw)) * pxPerMetre;
  const d = Math.hypot(x, y), pinned = d > rim, k = pinned ? rim / d : 1;
  return { x: x * k, y: y * k, pinned, angle: Math.atan2(x, -y) };
}

/**
 * Where on the screen to show somebody who is out of the picture, from -1 to 1. `turn` is how far one would have to
 * turn to face them, in radians, positive to the left. From the side it moves along the bottom to the middle for
 * somebody right behind: with only two sides to choose from, it would jump across the screen at every step.
 */
export function rimSpot(turn: number, edge = 0.84) {
  const a = Math.min(Math.PI, Math.abs(turn)), back = Math.max(0, (a - Math.PI / 2) / (Math.PI / 2));
  return { x: -Math.sign(turn) * edge * (1 - back), y: -0.2 - 0.25 * back, behind: a > 2.6 };
}
