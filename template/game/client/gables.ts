import * as THREE from "three";
import type { HouseParts, Material } from "./houses.ts";
import { triangulate } from "./mesher.ts";

/** Tops of old fronts as the register of listed buildings describes them, see template/pipeline/monuments.py. */
export type Gable = "step" | "neck" | "bell" | "spout" | "point" | "raised" | "cornice";
type P2 = [number, number];

/** Half of the outline, from the shoulder up to the middle, in parts of half the width and of the height. */
const HALF: Record<"step" | "neck" | "bell" | "spout" | "point", (w: number, h: number) => P2[]> = {
  step: (w, h) => { const n = Math.max(3, Math.min(6, Math.round(h / 0.62))), out: P2[] = [], end = Math.min(0.55, w * 0.3); for (let i = 0; i < n; i++) { const x = w - ((w - end) * i) / (n - 1 || 1), y = (h * i) / n; out.push([x, y], [x, y + h / n]); } return out; },
  neck: (w, h) => { const neck = Math.min(w * 0.56, 1.5); return [[w, 0], [w, 0.12], [neck, 0.12], [neck, h * 0.84]]; },
  bell: (w, h) => { const top = Math.min(w * 0.42, 1.05), out: P2[] = [[w, 0]]; for (let i = 1; i <= 9; i++) { const t = i / 9; out.push([top + (w - top) * (1 - Math.sin((t * Math.PI) / 2)) ** 1.15, h * 0.84 * t]); } return out; },
  spout: (w, h) => { const top = Math.min(0.5, w * 0.25); return [[w, 0], [top, h * 0.86], [top, h]]; },
  point: (w, h) => [[w, 0], [0.12, h]],
};

/**
 * Draws the top of a front between `from` and `from + width` along it. `at(along, height, out)` is a place on that wall, `base` how
 * high the shoulders are and `peak` how high the roof behind it reaches.
 */
export function gable(kind: Gable, parts: HouseParts, at: (a: number, y: number, out: number) => THREE.Vector3, n: THREE.Vector3, from: number, width: number, base: number, peak: number, wall: THREE.Color, material: Material, night: boolean, seed: number, above: (a: number, y: number, w: number, h: number) => number = (_a, y) => y) {
  const mid = from + width / 2, side = at(1, 0, 0).sub(at(0, 0, 0)), up = new THREE.Vector3(0, 1, 0), pale = new THREE.Color("#e3dccb"), flat = (): P2 => [0, 0], f = parts.frames, luck = Math.abs(Math.sin(seed * 12.9898) * 43758.5453) % 1;
  const box = (a: number, y: number, w: number, h: number, out: number, c: THREE.Color, back = 0) => {
    f.quad([at(a, y, out), at(a + w, y, out), at(a + w, y + h, out), at(a, y + h, out)], n, c, flat);
    for (const [e, s] of [[a, -1], [a + w, 1]]) f.quad([at(e, y, back), at(e, y, out), at(e, y + h, out), at(e, y + h, back)], side.clone().multiplyScalar(s), c, flat);
    f.quad([at(a, y + h, back), at(a + w, y + h, back), at(a + w, y + h, out), at(a, y + h, out)], up, c, flat); f.quad([at(a, y, back), at(a + w, y, back), at(a + w, y, out), at(a, y, out)], up.clone().negate(), c.clone().multiplyScalar(0.7), flat);
  };
  const beam = (y: number) => { box(mid - 0.07, y, 0.14, 0.2, 1.05, new THREE.Color("#3a2c22"), -0.1); box(mid - 0.015, y - 0.22, 0.03, 0.22, 0.95, new THREE.Color("#2b2d2e"), 0.9); };
  if (kind === "cornice" || kind === "raised") {
    // A wooden cornice on brackets, painted white.
    const y = base - 0.62;
    box(from, y, width, 0.3, 0.07, pale); box(from - 0.04, y + 0.3, width + 0.08, 0.16, 0.34, pale); box(from - 0.08, y + 0.46, width + 0.16, 0.13, 0.44, pale);
    const k = Math.max(2, Math.round(width / 1.6)); for (let i = 0; i <= k; i++) box(from + (i / k) * (width - 0.2), y + 0.02, 0.2, 0.3, 0.26, pale);
    if (kind === "raised") { const w = Math.min(width * 0.42, 2.6), m = base + 0.02; box(mid - w / 2, m, w, 0.85, 0.06, pale, -0.25); box(mid - w / 2 - 0.1, m + 0.85, w + 0.2, 0.12, 0.2, pale, -0.3); f.tri(at(mid - w / 2, m + 0.97, 0.05), at(mid + w / 2, m + 0.97, 0.05), at(mid, m + 1.4, 0.05), n, flat, pale); }
    else if (luck < 0.45) beam(base + 0.05);
    return;
  }
  const h = Math.max(1.7, Math.min(4.6, peak - base + 0.35)), w = width / 2, half = HALF[kind](w, h), ring: P2[] = [[mid - w, base - 0.02], [mid + w, base - 0.02], ...half.map(([x, y]): P2 => [mid + x, base + y]), ...[...half].reverse().map(([x, y]): P2 => [mid - x, base + y])];
  const outline = ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01; }), uv = (p: THREE.Vector3): P2 => [p.dot(side) / 2, p.y / 2], m = parts.walls[material];
  triangulate([outline.map(([a, y]) => at(a, y, 0.05))], n, (p, q, r) => m.tri(p, q, r, n, uv, wall));
  triangulate([outline.map(([a, y]) => at(a, y, -0.33))], n, (p, q, r) => m.tri(r, q, p, n.clone().negate(), uv, wall));
  // Stone along the edge: caps on the steps, a rim on a bell, scrolls beside a neck.
  const rim = kind === "step" ? 0.09 : 0.12;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length], d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (Math.max(p[1], q[1]) < base + 0.05 || d < 0.02) return;
    const ox = ((q[1] - p[1]) / d), oy = (-(q[0] - p[0]) / d), flatTop = Math.abs(oy) > 0.9, c = kind === "point" || kind === "spout" || (kind === "step" && !flatTop) ? wall.clone().multiplyScalar(0.9) : pale, t = kind === "step" && !flatTop ? 0.01 : rim;
    const e: P2[] = [[p[0], p[1]], [q[0], q[1]], [q[0] + ox * t, q[1] + oy * t], [p[0] + ox * t, p[1] + oy * t]], nn = side.clone().multiplyScalar(ox).add(up.clone().multiplyScalar(oy)).normalize();
    f.quad(e.map(([a, y]) => at(a, y, 0.11)), n, c, flat); f.quad([at(e[3][0], e[3][1], 0.11), at(e[2][0], e[2][1], 0.11), at(e[2][0], e[2][1], -0.36), at(e[3][0], e[3][1], -0.36)], nn, c, flat);
  });
  if (kind === "neck") {
    const neck = half[2][0];
    for (const s of [-1, 1]) {
      // The claw: a quarter of a wave from the shoulder up along the neck.
      const claw: P2[] = [[mid + s * neck, base + 0.12]], wide = Math.min(w - neck, 1.1), high = h * 0.62; for (let i = 0; i <= 8; i++) { const t = i / 8; claw.push([mid + s * (neck + wide * (1 - t) ** 1.9), base + 0.12 + high * t]); }
      const pts = s > 0 ? claw : [...claw].reverse(); triangulate([pts.map(([a, y]) => at(a, y, 0.12))], n, (p, q, r) => f.tri(p, q, r, n, flat, pale));
      for (let k = 0; k < 10; k++) { const a0 = (k / 10) * Math.PI * 2, a1 = ((k + 1) / 10) * Math.PI * 2, c: P2 = [mid + s * (neck + wide * 0.62), base + 0.36], r = Math.min(0.26, wide * 0.34); f.tri(at(c[0], c[1], 0.17), at(c[0] + Math.cos(a0) * r, c[1] + Math.sin(a0) * r, 0.17), at(c[0] + Math.cos(a1) * r, c[1] + Math.sin(a1) * r, 0.17), n, flat, pale.clone().multiplyScalar(0.93)); }
    }
  }
  if (kind === "neck" || kind === "bell") {
    // A small pediment on top, pointed or round.
    const t = half.at(-1)![0], y = base + half.at(-1)![1]; box(mid - t - 0.1, y, t * 2 + 0.2, 0.14, 0.22, pale, -0.36);
    const r = t + 0.06, k = h * 0.16 + 0.15; if (luck < 0.5) f.tri(at(mid - r, y + 0.14, 0.1), at(mid + r, y + 0.14, 0.1), at(mid, y + 0.14 + k, 0.1), n, flat, pale);
    else for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI, b = ((i + 1) / 8) * Math.PI; f.tri(at(mid, y + 0.14, 0.1), at(mid + Math.cos(a) * r, y + 0.14 + Math.sin(a) * k, 0.1), at(mid + Math.cos(b) * r, y + 0.14 + Math.sin(b) * k, 0.1), n, flat, pale); }
  }
  // The loft: a shuttered door to hoist goods in, and the beam for the rope above it.
  const lw = Math.min(0.95, width * 0.24), low = base + Math.min(0.5, h * 0.16), want = Math.min(1.35, h * 0.42);
  // Above the windows of the floor below, and no higher than the gable is wide enough.
  const ly = above(mid - lw / 2, low, lw, want), lh = Math.min(want, base + h * 0.16 + want + 0.25 - ly);
  if (lh > 0.55) parts.openings.add([at(mid - lw / 2, ly, 0.07), at(mid + lw / 2, ly, 0.07), at(mid + lw / 2, ly + lh, 0.07), at(mid - lw / 2, ly + lh, 0.07)], n, lw, lh, { across: 2, rows: 2, lit: night && luck < 0.3, seed }, new THREE.Color("#efece2"), new THREE.Color("#33424e"), wall);
  beam(Math.min(base + h * 0.8, low + want + 0.28));
}
