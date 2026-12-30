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
