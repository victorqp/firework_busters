import { insideRing, type Pt } from "./places.ts";

const STEP = 2;

/** Hills, slopes and ditches: height of the ground in metres above or below the streets, from one value per 2 metres. */
export class Relief {
  private readonly grids = new Map<string, Int16Array>();
  readonly nodes: number;
  /** Bridges: level, whatever the ground below them does. */
  private readonly spans = new Map<string, { rings: Pt[][]; plane: Plane; x0: number; x1: number; y0: number; y1: number }[]>();

  /** `packed` holds, per chunk, heights in steps of 5 cm; 1000 + n stands for n zeros, and zeros at the end are left out. */
  constructor(packed: Record<string, number[]>, private readonly size: number, spans: Record<string, [rings: Pt[][], plane: Plane][]> = {}) {
    for (const [k, list] of Object.entries(spans)) this.spans.set(k, list.map(([rings, plane]) => { const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]); return { rings, plane, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; }));
    this.nodes = size / STEP + 1;
    for (const [key, list] of Object.entries(packed)) {
      const grid = new Int16Array(this.nodes ** 2);
      let at = 0;
      for (const v of list) if (v >= 1000) at += v - 1000; else grid[at++] = v;
      this.grids.set(key, grid);
    }
  }

  /** Heights of a chunk by row from the south, or null where all is level. */
  grid(key: string) { return this.grids.get(key) ?? null; }

  /** Height of the bridge that is here, or whose edge is within a hand's breadth; null without one. */
  span(x: number, y: number, edge = 0.3): number | null {
    for (const { rings, plane, x0, x1, y0, y1 } of this.spans.get(`${Math.floor(x / this.size)},${Math.floor(y / this.size)}`) ?? [])
      if (x > x0 - edge && x < x1 + edge && y > y0 - edge && y < y1 + edge && ((insideRing([x, y], rings[0]) && !rings.slice(1).some((h) => insideRing([x, y], h))) || (edge > 0 && besideRing(x, y, rings[0], edge)))) return onPlane(plane, x, y);
    return null;
  }

  height(x: number, y: number): number { return (this.spans.size ? this.span(x, y) : null) ?? this.bed(x, y); }
  /** The ground itself, also below a bridge. */
  bed(x: number, y: number): number {
    const i = Math.floor(x / this.size), j = Math.floor(y / this.size), g = this.grids.get(`${i},${j}`);
    if (!g) return 0;
    const u = (x - i * this.size) / STEP, v = (y - j * this.size) / STEP, a = Math.min(this.nodes - 2, Math.floor(u)), b = Math.min(this.nodes - 2, Math.floor(v)), s = u - a, t = v - b, n = b * this.nodes + a;
    // The same two triangles per square as are drawn, so feet stay on the grass.
    const p = g[n], q = g[n + 1], r = g[n + this.nodes], w = g[n + this.nodes + 1];
    return (s >= t ? p + s * (q - p) + t * (w - q) : p + t * (r - p) + s * (w - r)) / 20;
  }
}

/** A bridge as one even slope: height in cm at the origin, thousandths of a cm per metre along x and y, lowest and highest. */
export type Plane = [number, number, number, number, number];
export const onPlane = ([c, gx, gy, low, high]: Plane, x: number, y: number) => Math.max(low, Math.min(high, c + (gx * x + gy * y) / 1000)) / 100;
const besideRing = (x: number, y: number, ring: Pt[], edge: number) => ring.some(([ax, ay], i) => {
  const [bx, by] = ring[(i + 1) % ring.length], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy) < edge;
});
