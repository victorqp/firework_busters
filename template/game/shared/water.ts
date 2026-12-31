import { insideRing, type Pt } from "./places.ts";

const CELL = 40;

/** Where nobody can walk: ponds, canals and ditches with water. The map file leaves out the water under every bridge. */
export class Water {
  private readonly cells = new Map<string, Pt[][][]>();

  /** Each piece of water is its outline followed by its islands. */
  constructor(pieces: Pt[][][]) {
    for (const rings of pieces) {
      const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]);
      for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i++) for (let j = Math.floor(Math.min(...ys) / CELL); j <= Math.floor(Math.max(...ys) / CELL); j++) {
        const k = `${i},${j}`;
        if (!this.cells.has(k)) this.cells.set(k, []);
        this.cells.get(k)!.push(rings);
      }
    }
  }

  at(x: number, y: number): boolean {
    const here = this.cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`);
    return Boolean(here?.some((r) => insideRing([x, y], r[0]) && !r.slice(1).some((h) => insideRing([x, y], h))));
  }
  /** Whether one can go straight from a to b with dry feet. */
  clear(a: Pt, b: Pt): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.5));
    for (let i = 1; i <= n; i++) if (this.at(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n)) return false;
    return true;
  }
}
