const STEP = 2;

/** Hills, slopes and ditches: height of the ground in metres above or below the streets, from one value per 2 metres. */
export class Relief {
  private readonly grids = new Map<string, Int16Array>();
  readonly nodes: number;

  /** `packed` holds, per chunk, heights in steps of 5 cm; 1000 + n stands for n zeros, and zeros at the end are left out. */
  constructor(packed: Record<string, number[]>, private readonly size: number) {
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

  height(x: number, y: number): number {
    const i = Math.floor(x / this.size), j = Math.floor(y / this.size), g = this.grids.get(`${i},${j}`);
    if (!g) return 0;
    const u = (x - i * this.size) / STEP, v = (y - j * this.size) / STEP, a = Math.min(this.nodes - 2, Math.floor(u)), b = Math.min(this.nodes - 2, Math.floor(v)), s = u - a, t = v - b, n = b * this.nodes + a;
    // The same two triangles per square as are drawn, so feet stay on the grass.
    const p = g[n], q = g[n + 1], r = g[n + this.nodes], w = g[n + this.nodes + 1];
    return (s >= t ? p + s * (q - p) + t * (w - q) : p + t * (r - p) + s * (w - r)) / 20;
  }
}
