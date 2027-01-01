import type { Pt } from "./places.ts";

const CELL = 10;
/** A square of the map as one small whole number; that takes far less memory than text. */
const key = (i: number, j: number) => (i + 2048) * 4096 + j + 2048;

/** Building walls on the ground: they block sight and movement. */
export class Walls {
  /** Four numbers per wall. A city centre has 200,000 of them and the server has little memory. */
  private all = new Float64Array(4096);
  private size = 0;
  private cells = new Map<number, number[]>();

  add(ax: number, ay: number, bx: number, by: number) {
    const at = this.size;
    if (at + 4 > this.all.length) { const more = new Float64Array(Math.ceil(this.all.length * 1.5 / 4) * 4); more.set(this.all); this.all = more; }
    this.all[at] = ax; this.all[at + 1] = ay; this.all[at + 2] = bx; this.all[at + 3] = by; this.size += 4;
    for (let i = Math.floor(Math.min(ax, bx) / CELL); i <= Math.floor(Math.max(ax, bx) / CELL); i++)
      for (let j = Math.floor(Math.min(ay, by) / CELL); j <= Math.floor(Math.max(ay, by) / CELL); j++) {
        const k = key(i, j), cell = this.cells.get(k);
        if (cell) cell.push(at); else this.cells.set(k, [at]);
      }
  }

  /** Whether nothing stands between two points. */
  clear([px, py]: Pt, [qx, qy]: Pt): boolean {
    const dx = qx - px, dy = qy - py, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (CELL / 2))), seen = new Set<number>(), w = this.all;
    for (let n = 0; n <= steps; n++) {
      // Look at the neighbours too, so that no cell the line only touches is skipped.
      const ci = Math.floor((px + (dx * n) / steps) / CELL), cj = Math.floor((py + (dy * n) / steps) / CELL);
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
        const k = key(i, j);
        if (seen.has(k)) continue;
        seen.add(k);
        for (const s of this.cells.get(k) ?? []) {
          const ax = w[s], ay = w[s + 1], bx = w[s + 2], by = w[s + 3];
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
    // From the cell of the point outward, ring by ring, until no nearer wall is possible. Asked for many places at a time.
    const w = this.all, ci = Math.floor(x / CELL), cj = Math.floor(y / CELL), inner = Math.min(x - ci * CELL, (ci + 1) * CELL - x, y - cj * CELL, (cj + 1) * CELL - y);
    let best = reach * reach;
    for (let r = 0; r === 0 || (inner + (r - 1) * CELL) ** 2 < best; r++)
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j += Math.abs(i - ci) === r || r === 0 ? 1 : 2 * r) {
        const cell = this.cells.get(key(i, j));
        if (cell) for (const s of cell) {
          const ax = w[s], ay = w[s + 1], dx = w[s + 2] - ax, dy = w[s + 3] - ay, px = x - ax, py = y - ay, t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
          best = Math.min(best, (px - t * dx) ** 2 + (py - t * dy) ** 2);
        }
      }
    return Math.sqrt(best);
  }

  /** Push somebody out of the walls. */
  resolve(p: { x: number; y: number }, r: number) {
    for (let i = Math.floor((p.x - r) / CELL); i <= Math.floor((p.x + r) / CELL); i++)
      for (let j = Math.floor((p.y - r) / CELL); j <= Math.floor((p.y + r) / CELL); j++)
        for (const s of this.cells.get(key(i, j)) ?? []) {
          const [ox, oy] = offset(p.x, p.y, this.all, s), d = Math.hypot(ox, oy);
          if (d < r && d > 1e-6) { p.x += (ox / d) * (r - d); p.y += (oy / d) * (r - d); }
        }
  }
}

function offset(x: number, y: number, all: Float64Array, s: number): [number, number] {
  const ax = all[s], ay = all[s + 1], bx = all[s + 2], by = all[s + 3];
  const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return [x - ax - t * dx, y - ay - t * dy];
}
