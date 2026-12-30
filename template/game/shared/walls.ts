import type { Pt } from "./places.ts";

type Segment = [number, number, number, number];
const CELL = 10;

/** Building walls on the ground: they block sight and movement. */
export class Walls {
  private cells = new Map<string, Segment[]>();

  add(ax: number, ay: number, bx: number, by: number) {
    const s: Segment = [ax, ay, bx, by];
    for (let i = Math.floor(Math.min(ax, bx) / CELL); i <= Math.floor(Math.max(ax, bx) / CELL); i++)
      for (let j = Math.floor(Math.min(ay, by) / CELL); j <= Math.floor(Math.max(ay, by) / CELL); j++) {
        const k = `${i},${j}`;
        if (!this.cells.has(k)) this.cells.set(k, []);
        this.cells.get(k)!.push(s);
      }
  }

  /** Whether nothing stands between two points. */
  clear([px, py]: Pt, [qx, qy]: Pt): boolean {
    const dx = qx - px, dy = qy - py, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (CELL / 2))), seen = new Set<string>();
    for (let n = 0; n <= steps; n++) {
      // Look at the neighbours too, so that no cell the line only touches is skipped.
      const ci = Math.floor((px + (dx * n) / steps) / CELL), cj = Math.floor((py + (dy * n) / steps) / CELL);
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
        const k = `${i},${j}`;
        if (seen.has(k)) continue;
        seen.add(k);
        for (const [ax, ay, bx, by] of this.cells.get(k) ?? []) {
          const ex = bx - ax, ey = by - ay, den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((ax - px) * ey - (ay - py) * ex) / den, u = ((ax - px) * dy - (ay - py) * dx) / den;
          if (t > 0 && t < 1 && u >= 0 && u <= 1) return false;
        }
      }
    }
    return true;
  }

  /** Distance to the nearest wall, looking no further than `reach`. */
  distance(x: number, y: number, reach: number): number {
    let best = reach;
    for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++)
      for (let j = Math.floor((y - reach) / CELL); j <= Math.floor((y + reach) / CELL); j++)
        for (const s of this.cells.get(`${i},${j}`) ?? []) best = Math.min(best, Math.hypot(...offset(x, y, s)));
    return best;
  }

  /** Push somebody out of the walls. */
  resolve(p: { x: number; y: number }, r: number) {
    for (let i = Math.floor((p.x - r) / CELL); i <= Math.floor((p.x + r) / CELL); i++)
      for (let j = Math.floor((p.y - r) / CELL); j <= Math.floor((p.y + r) / CELL); j++)
        for (const s of this.cells.get(`${i},${j}`) ?? []) {
          const [ox, oy] = offset(p.x, p.y, s), d = Math.hypot(ox, oy);
          if (d < r && d > 1e-6) { p.x += (ox / d) * (r - d); p.y += (oy / d) * (r - d); }
        }
  }
}

function offset(x: number, y: number, [ax, ay, bx, by]: Segment): [number, number] {
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return [x - ax - t * dx, y - ay - t * dy];
}
