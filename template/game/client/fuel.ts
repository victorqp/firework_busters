import * as THREE from "three";
import type { Sign } from "./storefront.ts";
import { Mesher, triangulate } from "./mesher.ts";

/** Colours of the edge of the roof: the whole edge, a wide band, a narrow one below it, and the ink of the name. */
const BRANDS: [RegExp, string, string, string, string][] = [[/shell/i, "#f4f3ee", "#f5b81c", "#d9262c", "#c8202b"], [/^bp\b/i, "#00833e", "#00833e", "#ffe600", "#ffffff"], [/esso/i, "#f4f3ee", "#d8232a", "#1f4e9e", "#d8232a"], [/total/i, "#f4f3ee", "#e4032e", "#1f5fae", "#e4032e"],
  [/texaco/i, "#2a2c2e", "#2a2c2e", "#e1251b", "#ffffff"], [/tinq/i, "#f4f3ee", "#0a8f43", "#ffd400", "#0a8f43"], [/tango/i, "#f4f3ee", "#1c2f8c", "#f08a00", "#1c2f8c"], [/q8/i, "#f4f3ee", "#103b8f", "#ffcf00", "#103b8f"], [/tamoil/i, "#f4f3ee", "#103b8f", "#e1251b", "#103b8f"]];

/** A petrol station: a flat roof on posts, pumps on an island below each pair of them, and the brand along the edge. */
export function fuel(ring: [number, number][], high: number, brand: string, ground: (x: number, y: number) => number, m: Mesher, signs: Sign[], block: (ax: number, ay: number, bx: number, by: number) => void) {
  const [, edge, band, thin, ink] = BRANDS.find(([r]) => r.test(brand)) ?? [/./, "#f4f3ee", "#2f6fb0", "#c9ced2", "#2f6fb0"], col = (c: string) => new THREE.Color(c), up = new THREE.Vector3(0, 1, 0), flat = (): [number, number] => [0, 0];
  const z = Math.min(...ring.map(([x, y]) => ground(x, y))), v = (x: number, y: number, h: number) => new THREE.Vector3(x, z + h, -y), under = high - 0.95, area = ring.reduce((s, [x, y], i) => { const [p, q] = ring[(i + 1) % ring.length]; return s + x * q - p * y; }, 0) / 2, turn = Math.sign(area) || 1;
  triangulate([ring.map(([x, y]) => v(x, y, high))], up, (a, b, c) => m.tri(a, b, c, up, flat, col("#c3c7c8"))); triangulate([ring.map(([x, y]) => v(x, y, under))], up, (a, b, c) => m.tri(a, b, c, up.clone().negate(), flat, col("#a9a59c")));
  let long = 0, best = 0;
  ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length], len = Math.hypot(bx - ax, by - ay); if (len < 0.1) return; if (len > best) { best = len; long = i; }
    const nx = ((by - ay) / len) * turn, ny = (-(bx - ax) / len) * turn, n = new THREE.Vector3(nx, 0, -ny), side = (y0: number, y1: number, out: number, c: string) => m.quad([v(ax + nx * out, ay + ny * out, y0), v(bx + nx * out, by + ny * out, y0), v(bx + nx * out, by + ny * out, y1), v(ax + nx * out, ay + ny * out, y1)], n, col(c), flat);
    side(under, high, 0, edge); side(under + 0.2, under + 0.62, 0.02, band); side(under + 0.03, under + 0.17, 0.02, thin);
    if (len > 9 && brand) {
      // The name near the corners, left to right for who looks at it.
      const w = Math.min(4, brand.length * 0.42), s = turn > 0 ? 1 : -1, ux = ((bx - ax) / len) * s, uy = ((by - ay) / len) * s, [ox, oy] = s > 0 ? [ax, ay] : [bx, by], at = (a: number, y: number) => v(ox + ux * a + nx * 0.05, oy + uy * a + ny * 0.05, y);
      signs.push({ text: brand.toLowerCase().includes("shell") ? "Shell" : brand, color: ink, back: edge, normal: n, corners: [at(0.8, under + 0.08), at(0.8 + w, under + 0.08), at(0.8 + w, high - 0.08), at(0.8, high - 0.08)] });
    }
  });
  // Two rows of posts along the longest side, each with its pumps.
  const [ax, ay] = ring[long], [bx, by] = ring[(long + 1) % ring.length], ux = (bx - ax) / best, uy = (by - ay) / best, nx = -uy * turn, ny = ux * turn, deep = Math.max(...ring.map(([x, y]) => (x - ax) * nx + (y - ay) * ny)), rows = deep > 8 ? [0.28, 0.72] : [0.5], n1 = Math.max(2, Math.round(best / 7));
  const box = (x: number, y: number, w: number, d: number, y0: number, h: number, c: THREE.Color) => { const q = (a: number, b: number, k: number) => v(x + ux * a + nx * b, y + uy * a + ny * b, k), pts: [number, number][] = [[-w, -d], [w, -d], [w, d], [-w, d]]; pts.forEach(([a, b], i) => { const [e, f] = pts[(i + 1) % 4], o = new THREE.Vector3(ux * (a + e) + nx * (b + f), 0, -(uy * (a + e) + ny * (b + f))).normalize(); m.quad([q(a, b, y0), q(e, f, y0), q(e, f, y0 + h), q(a, b, y0 + h)], o, c, flat); }); m.quad(pts.map(([a, b]) => q(a, b, y0 + h)), up, c, flat); };
  for (const r of rows) for (let i = 0; i < n1; i++) {
    const a = ((i + 0.5) / n1) * best, x = ax + ux * a + nx * deep * r, y = ay + uy * a + ny * deep * r, along = (k: number): [number, number] => [x + ux * k, y + uy * k];
    box(x, y, 0.16, 0.16, 0, under, col("#e3e4e1")); box(x, y, 2, 0.55, 0, 0.14, col("#b5b2aa"));
    for (const k of [-1.1, 1.1]) { const [px, py] = along(k); box(px, py, 0.42, 0.26, 0.14, 1.5, col("#eceded")); box(px, py, 0.43, 0.27, 1.15, 0.34, col("#2b2f33")); box(px, py, 0.43, 0.27, 1.6, 0.25, col(band)); }
    const [p, q] = along(-1.7), [s, t] = along(1.7); block(p, q, s, t);
  }
}
