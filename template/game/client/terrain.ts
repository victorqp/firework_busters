import * as THREE from "three";
import type { Relief } from "../shared/relief.ts";
import { triangulate } from "./mesher.ts";
import { points, type Chunk } from "./world.ts";

const STEP = 2, UP = new THREE.Vector3(0, 1, 0);

/**
 * Level ground is painted without depth, layer by layer. Under it lies this invisible floor with holes for hills and
 * ditches, so that the edge of a ditch hides what is behind it.
 */
export const FLOOR = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });

type P = [number, number];
/** The part of a convex shape on the side where f is not negative. */
function cut(shape: P[], f: (p: P) => number): P[] {
  const out: P[] = [];
  shape.forEach((p, i) => {
    const q = shape[(i + 1) % shape.length], a = f(p), b = f(q);
    if (a >= 0) out.push(p);
    if ((a > 0 && b < 0) || (a < 0 && b > 0)) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  });
  return out;
}

/** The floor of one chunk with holes for its slopes, or with `chunk` the slopes themselves, with grass, paths, water and so on draped over them. */
export function terrain(key: string, relief: Relief, size: number, chunk?: Chunk, order: string[] = [], mats: Record<string, THREE.Material> = {}, level?: number[][][]): THREE.Object3D | null {
  const [ci, cj] = key.split(",").map(Number), x0 = ci * size, y0 = cj * size, grid = relief.grid(key), n = relief.nodes, hills = new THREE.Group();
  const flat: number[] = [], quad = (ax: number, ay: number, bx: number, by: number) => flat.push(ax, -0.03, -ay, bx, -0.03, -ay, bx, -0.03, -by, ax, -0.03, -ay, bx, -0.03, -by, ax, -0.03, -by);
  const floor = () => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(flat, 3)); const m = new THREE.Mesh(g, FLOOR); m.renderOrder = -60; return m; };
  if (level && !chunk) {
    // With canals the edges have to be exact, so the outline comes from the map file.
    for (const rings of level) triangulate(rings.map((r) => points(r).map(([x, y]) => new THREE.Vector3(x, -0.03, -y))), UP, (a, b, c) => { const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) > 0; for (const p of up ? [a, b, c] : [a, c, b]) flat.push(p.x, p.y, p.z); });
    return floor();
  }
  if (!grid) { if (chunk) return null; quad(x0, y0, x0 + size, y0 + size); return floor(); }

  const at = (i: number, j: number) => grid[j * n + i], active = (i: number, j: number) => Boolean(at(i, j) || at(i + 1, j) || at(i, j + 1) || at(i + 1, j + 1));
  const slope = (i: number, j: number) => {
    const c = (a: number, b: number) => at(Math.max(0, Math.min(n - 1, a)), Math.max(0, Math.min(n - 1, b))) / 20;
    return new THREE.Vector3(-(c(i + 1, j) - c(i - 1, j)) / (2 * STEP), 1, (c(i, j + 1) - c(i, j - 1)) / (2 * STEP)).normalize();
  };
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], index: number[] = [], seen = new Int32Array(n * n).fill(-1);
  const node = (i: number, j: number) => {
    const k = j * n + i;
    if (seen[k] < 0) {
      seen[k] = pos.length / 3;
      const x = x0 + i * STEP, y = y0 + j * STEP, s = slope(i, j);
      pos.push(x, at(i, j) / 20, -y); nor.push(s.x, s.y, s.z); uv.push(x, -y);
    }
    return seen[k];
  };
  for (let j = 0; j + 1 < n; j++) for (let i = 0, from = 0; i < n; i++) {
    const on = i + 1 < n && active(i, j);
    if (on || i + 1 === n) { if (!chunk && i > from) quad(x0 + from * STEP, y0 + j * STEP, x0 + i * STEP, y0 + (j + 1) * STEP); from = i + 1; }
    if (chunk && on) { const a = node(i, j), b = node(i + 1, j), c = node(i + 1, j + 1), d = node(i, j + 1); index.push(a, b, c, a, c, d); }
  }
  if (!chunk) return floor();
  const attributes = (p: number[], q: number[], t: number[]) => ({ position: new THREE.Float32BufferAttribute(p, 3), normal: new THREE.Float32BufferAttribute(q, 3), uv: new THREE.Float32BufferAttribute(t, 2) });
  const mesh = (list: ReturnType<typeof attributes>, mat: THREE.Material, idx?: number[]) => {
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(list)) g.setAttribute(name, a);
    if (idx) g.setIndex(idx);
    hills.add(new THREE.Mesh(g, mat));
  };
  // Whatever covers a whole square uses the same corners as the grass.
  const shared = attributes(pos, nor, uv);
  mesh(shared, mats.grass, index);

  for (const kind of order) {
    if (kind === "grass" || !chunk.ground[kind] || (kind === "water" && chunk.sheet)) continue;
    const p: number[] = [], q: number[] = [], t: number[] = [], whole: number[] = [];
    const put = (shape: P[]) => {
      const [i, j] = [shape.reduce((s, c) => s + c[0], 0) / shape.length, shape.reduce((s, c) => s + c[1], 0) / shape.length], s = slope(Math.round((i - x0) / STEP), Math.round((j - y0) / STEP));
      for (let k = 1; k + 1 < shape.length; k++) {
        const three = [shape[0], shape[k], shape[k + 1]], area = (three[1][0] - three[0][0]) * (three[2][1] - three[0][1]) - (three[2][0] - three[0][0]) * (three[1][1] - three[0][1]);
        if (Math.abs(area) < 1e-6) continue;
        for (const [x, y] of area > 0 ? three : [three[0], three[2], three[1]]) { p.push(x, height(x, y), -y); q.push(s.x, s.y, s.z); t.push(x, -y); }
      }
    };
    // Inside this chunk even on its very edge.
    const height = (x: number, y: number) => relief.bed(Math.min(x, x0 + size - 1e-4), Math.min(y, y0 + size - 1e-4));
    for (const rings of chunk.ground[kind]) {
      const shape = rings.map((r) => points(r)), xs = shape[0].map((c) => c[0]), ys = shape[0].map((c) => c[1]);
      const low = (v: number, o: number) => Math.max(0, Math.floor((v - o) / STEP)), high = (v: number, o: number) => Math.min(n - 2, Math.floor((v - o) / STEP));
      let any = false;
      for (let i = low(Math.min(...xs), x0); !any && i <= high(Math.max(...xs), x0); i++) for (let j = low(Math.min(...ys), y0); !any && j <= high(Math.max(...ys), y0); j++) any = active(i, j);
      if (!any) continue;
      triangulate(shape.map((r) => r.map(([x, y]) => new THREE.Vector3(x, 0, -y))), UP, (a, b, c) => {
        const tri: P[] = [[a.x, -a.z], [b.x, -b.z], [c.x, -c.z]];
        const around = (u: number, v: number) => { let low = 0, high = 0; for (let k = 0; k < 3; k++) { const [e, f] = [tri[k], tri[(k + 1) % 3]], s = (f[0] - e[0]) * (v - e[1]) - (f[1] - e[1]) * (u - e[0]); if (s < -1e-9) low++; if (s > 1e-9) high++; } return !low || !high; };
        const tx = tri.map((v) => v[0]), ty = tri.map((v) => v[1]);
        for (let i = low(Math.min(...tx), x0); i <= high(Math.max(...tx), x0); i++) {
          const l = x0 + i * STEP;
          let column: P[] | null = null;
          for (let j = low(Math.min(...ty), y0); j <= high(Math.max(...ty), y0); j++) {
            if (!active(i, j)) continue;
            const d = y0 + j * STEP;
            if (around(l, d) && around(l + STEP, d) && around(l + STEP, d + STEP) && around(l, d + STEP)) {
              const [e, f, g, h] = [node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1)];
              whole.push(e, f, g, e, g, h);
              continue;
            }
            const cell = cut(cut((column ??= cut(cut(tri, (v) => v[0] - l), (v) => l + STEP - v[0])), (v) => v[1] - d), (v) => d + STEP - v[1]), side = (v: P) => v[0] - l - (v[1] - d);
            // Along the diagonal of the square, to lie exactly on the grass.
            for (const half of [cut(cell, side), cut(cell, (v) => -side(v))]) if (half.length > 2) put(half);
          }
        }
      });
    }
    if (whole.length) mesh(shared, mats[kind], whole);
    if (p.length) mesh(attributes(p, q, t), mats[kind]);
  }
  return hills;
}
