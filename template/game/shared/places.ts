export type Pt = [number, number];

export function insideRing([x, y]: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** Closest spot on any of the lines, looking from there towards the target. */
export function snapToWay(target: Pt, lines: Pt[][]): { x: number; y: number; yaw: number; along: number } {
  let best = { x: target[0], y: target[1], yaw: 0, along: 0 }, near = Infinity;
  for (const line of lines) for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = line[i], dx = line[i + 1][0] - ax, dy = line[i + 1][1] - ay;
    const t = Math.max(0, Math.min(1, ((target[0] - ax) * dx + (target[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
    const x = ax + t * dx, y = ay + t * dy, d = Math.hypot(target[0] - x, target[1] - y);
    if (d >= near) continue;
    near = d;
    // Look at the target; when standing on it, look along the way.
    const [lx, ly] = d > 0.5 ? [target[0] - x, target[1] - y] : [dx, dy];
    best = { x, y, yaw: Math.atan2(-lx, ly), along: Math.atan2(-dx, dy) };
  }
  return best;
}
