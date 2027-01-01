import * as THREE from "three";
import { Mesher } from "./mesher.ts";
import { rand } from "./textures.ts";
import type { Building } from "./world.ts";

type At = (across: number, y: number, out: number) => THREE.Vector3;
const c = (list: string[]) => list.map((x) => new THREE.Color(x));
const WARM = c(["#ffd08a", "#ffc46e", "#ffdca6"]), COOL = c(["#dcebff", "#bcd9ff"]), MIXED = c(["#ff4b3e", "#ffc53d", "#4fd06a", "#4a9bff", "#ff7ad0"]), RED_GREEN = c(["#ff3b30", "#3fcf5e"]), GOLD = c(["#ffb52e", "#fff0c2"]);
const PINE = new THREE.Color("#24472d"), RED = new THREE.Color("#b3202a"), WOOD = new THREE.Color("#7a5a3a"), STAR = new THREE.Color("#ffe08a");
const UP = new THREE.Vector3(0, 1, 0);

/** Small lights and ornaments of one map chunk. */
export class DecorParts {
  solid = new Mesher();
  /** Shapes that shine by themselves, such as stars. */
  bright = new Mesher();
  banners = new Mesher();
  points: number[] = [];
  colors: number[] = [];
  light(p: THREE.Vector3, color: THREE.Color) { this.points.push(p.x, p.y, p.z); this.colors.push(color.r, color.g, color.b); }
}

/** What one household put up. Level 0 is nothing, 3 is the house people come to look at. */
export interface Plan { level: number; colors: THREE.Color[]; seed: number; flat: boolean }

/**
 * Decide per house, always with the same result. Part of the chance is shared by the block, so that
 * lavish houses tend to have decorated neighbours. About 30% nothing, 45% simple, 20% rich, 5% lavish.
 */
export function plan(b: Building): Plan {
  const seed = b.o[0] * 7 + b.o[1] * 13 + 77, block = Math.floor(b.o[0] / 7000) * 31 + Math.floor(b.o[1] / 7000) * 101 + 5;
  const u = 0.55 * rand(seed) + 0.45 * rand(block), k = rand(seed + 1);
  // Only homes; blocks of flats just decorate their windows.
  const level = !b.n ? 0 : u < 0.385 ? 0 : u < 0.648 ? 1 : u < 0.843 ? 2 : 3;
  return { level, seed, flat: b.n.includes("-"), colors: k < 0.62 ? WARM : k < 0.76 ? COOL : k < 0.88 ? MIXED : k < 0.95 ? GOLD : RED_GREEN };
}

const pick = (p: Plan, i: number) => p.colors[Math.floor(rand(p.seed + i * 17) * p.colors.length)];

/** Lights along a line, hanging in small curves when `sag` is set. */
function string(d: DecorParts, p: Plan, a: THREE.Vector3, b: THREE.Vector3, gap = 0.32, sag = 0) {
  const n = Math.max(1, Math.round(a.distanceTo(b) / gap));
  for (let i = 0; i <= n; i++) {
    const q = a.clone().lerp(b, i / n);
    q.y -= sag * Math.abs(Math.sin((i / n) * Math.PI * Math.max(1, Math.round((n * gap) / 1.8))));
    d.light(q, pick(p, i));
  }
}

function star(m: Mesher, at: At, a: number, y: number, r: number, out: number, n: THREE.Vector3, color = STAR) {
  const tips = Array.from({ length: 10 }, (_, i) => { const t = (i / 10) * Math.PI * 2 + Math.PI / 2, q = i % 2 ? r * 0.42 : r; return at(a + Math.cos(t) * q, y + Math.sin(t) * q, out); }), mid = at(a, y, out);
  tips.forEach((t, i) => m.tri(mid, t, tips[(i + 1) % 10], n, () => [0, 0], color));
}

/** Lights under the eaves: follow the upper edge of the front, whatever its shape. */
export function eaves(d: DecorParts, p: Plan, ring: THREE.Vector3[], n: THREE.Vector3) {
  if (p.flat || p.level < 2 && rand(p.seed + 2) > 0.45 || !p.level) return;
  const mid = (Math.min(...ring.map((q) => q.y)) + Math.max(...ring.map((q) => q.y))) / 2, icicles = p.level > 1 && rand(p.seed + 3) > 0.5;
  ring.forEach((q, i) => {
    const r = ring[(i + 1) % ring.length];
    if (q.y < mid || r.y < mid || Math.hypot(q.x - r.x, q.z - r.z) < 0.6) return;
    const a = q.clone().addScaledVector(n, 0.12), b = r.clone().addScaledVector(n, 0.12);
    a.y -= 0.12; b.y -= 0.12;
    string(d, p, a, b, 0.34, icicles ? 0 : 0.1);
    if (icicles) for (let t = 0, m = Math.round(a.distanceTo(b) / 0.34); t <= m; t++) {
      const top = a.clone().lerp(b, t / m), len = [0.25, 0.55, 0.38, 0.7][t % 4];
      for (let y = 0.17; y < len; y += 0.17) d.light(top.clone().setY(top.y - y), pick(p, t));
    }
  });
}

/** The front door: a wreath, lights around the frame, sometimes a banner above the window. */
export function door(d: DecorParts, p: Plan, at: At, a: number, low: number, w: number, n: THREE.Vector3) {
  if (!p.level) return;
  if (rand(p.seed + 4) < 0.35 + p.level * 0.2) {
    const mid = a + w / 2, y = low + 1.28;
    for (let i = 0; i < 14; i++) {
      const t0 = (i / 14) * Math.PI * 2, t1 = ((i + 1) / 14) * Math.PI * 2, q = (t: number, r: number) => at(mid + Math.cos(t) * r, y + Math.sin(t) * r, 0.1);
      d.solid.quad([q(t0, 0.13), q(t1, 0.13), q(t1, 0.24), q(t0, 0.24)], n, i % 3 ? PINE : PINE.clone().multiplyScalar(1.5));
      if (p.level > 1 && i % 2) d.light(at(mid + Math.cos(t0) * 0.19, y + Math.sin(t0) * 0.19, 0.13), pick(p, i));
    }
    for (const s of [-1, 1]) d.solid.tri(at(mid, y - 0.2, 0.12), at(mid + s * 0.13, y - 0.13, 0.12), at(mid + s * 0.13, y - 0.29, 0.12), n, () => [0, 0], RED);
  }
  if (!p.flat && (p.level > 1 || rand(p.seed + 5) < 0.25)) {
    string(d, p, at(a - 0.12, low + 0.1, 0.12), at(a - 0.12, low + 2.45, 0.12), 0.26);
    string(d, p, at(a - 0.12, low + 2.45, 0.12), at(a + w + 0.12, low + 2.45, 0.12), 0.26);
    string(d, p, at(a + w + 0.12, low + 2.45, 0.12), at(a + w + 0.12, low + 0.1, 0.12), 0.26);
  }
}

/** A window: tree, star, candle arch or lights along the frame. `big` is a living room window. */
export function windowDecor(d: DecorParts, p: Plan, at: At, a: number, y: number, w: number, h: number, n: THREE.Vector3, big: boolean, key: number) {
  if (!p.level) return;
  const r = rand(key + 60), chance = 0.2 + p.level * 0.2, out = 0.1;
  if (big && r < chance + 0.15 && w > 0.75 && h > 0.9) {
    // The tree stands behind the glass, so it is as flat as the window from outside, and never wider than the glass.
    const k = Math.min(1, (w * 0.42) / 0.42), side = Math.max(0.28 * w, 0.42 * k + 0.06), mid = rand(key + 61) > 0.5 ? a + side : a + w - side, base = y + 0.06, tall = Math.min(1.35, h - 0.2);
    for (let i = 0; i < 3; i++) { const b0 = base + 0.1 + (i * tall) / 4, half = (0.42 - i * 0.11) * k; d.solid.tri(at(mid - half, b0, out), at(mid + half, b0, out), at(mid, b0 + tall * 0.44, out), n, () => [0, 0], PINE); }
    for (let i = 0; i < 16; i++) { const t = rand(key + i + 70), half = 0.36 * (1 - t) * k; d.light(at(mid + (rand(key + i + 90) * 2 - 1) * half, base + 0.14 + t * tall * 0.85, out + 0.03), pick(p, i)); }
    star(d.bright, at, mid, base + 0.1 + tall * 0.95, 0.12, out + 0.02, n);
  } else if (r < chance + 0.3 && w > 0.7) {
    // Candle arch on the sill, seen in many Dutch windows in winter.
    const mid = a + w / 2, half = Math.min(0.32, w * 0.36);
    for (let i = -3; i <= 3; i++) { const x = mid + (i / 3) * half, tall = 0.42 - Math.abs(i) * 0.08; d.solid.quad([at(x - 0.012, y + 0.05, out), at(x + 0.012, y + 0.05, out), at(x + 0.012, y + tall, out), at(x - 0.012, y + tall, out)], n, WOOD); d.light(at(x, y + tall + 0.05, out + 0.02), WARM[0]); }
  } else if (r < chance + 0.42) star(d.bright, at, a + w / 2, y + h * 0.62, Math.min(0.27, w * 0.32), out, n);
  if (p.level === 3 || (p.level === 2 && rand(key + 62) < 0.3)) {
    const f = 0.1;
    for (const [q, s] of [[[a - f, y - f], [a - f, y + h + f]], [[a - f, y + h + f], [a + w + f, y + h + f]], [[a + w + f, y + h + f], [a + w + f, y - f]]] as const) string(d, p, at(q[0], q[1], out + 0.02), at(s[0], s[1], out + 0.02), 0.28);
  }
  if (big && w > 1.9 && p.level > 1 && rand(p.seed + 6) < 0.3) {
    const bw = Math.min(2.4, w), x = a + w / 2 - bw / 2, q = [at(x, y + h + 0.12, out), at(x + bw, y + h + 0.12, out), at(x + bw, y + h + 0.5, out), at(x, y + h + 0.5, out)], uv = [[0, 0], [1, 0], [1, 1], [0, 1]] as [number, number][];
    d.banners.quad(q, n, undefined, (v) => uv[q.indexOf(v)]);
  }
}

/** A pointed tree made of rings, with lights winding around it. */
function tree(d: DecorParts, p: Plan, x: number, z: number, tall: number, lights: number) {
  for (let layer = 0; layer < 3; layer++) {
    const y0 = tall * (0.12 + layer * 0.25), y1 = y0 + tall * 0.4, r = tall * (0.3 - layer * 0.075), top = new THREE.Vector3(x, y1, z);
    for (let i = 0; i < 9; i++) {
      const q = (t: number) => new THREE.Vector3(x + Math.cos(t) * r, y0, z + Math.sin(t) * r), t = ((i + 0.5) / 9) * Math.PI * 2;
      d.solid.tri(q((i / 9) * Math.PI * 2), q(((i + 1) / 9) * Math.PI * 2), top, new THREE.Vector3(Math.cos(t), 0.5, Math.sin(t)).normalize(), () => [0, 0], PINE);
    }
  }
  for (let i = 0; i < lights; i++) { const t = i / lights, a = t * Math.PI * 2 * Math.max(4, lights / 14), r = tall * 0.31 * (1 - t) + 0.03; d.light(new THREE.Vector3(x + Math.cos(a) * r, tall * (0.14 + t * 0.8), z + Math.sin(a) * r), pick(p, i)); }
  const n = new THREE.Vector3(0, 0, 1), side = new THREE.Vector3(1, 0, 0), size = Math.max(0.1, tall * 0.06);
  // Two crossed stars, seen from both sides, are visible from everywhere.
  for (const [dir, normal] of [[side, n], [n, side]]) for (const s of [1, -1]) star(d.bright, (a, y, o) => new THREE.Vector3(x, y, z).addScaledVector(dir, a).addScaledVector(normal, o), 0, tall + size * 0.6, size, 0.01 * s, normal.clone().multiplyScalar(s));
}

/** A reindeer of light wire, looking along the street. */
function reindeer(d: DecorParts, o: THREE.Vector3, along: THREE.Vector3) {
  const at = (a: number, y: number) => o.clone().addScaledVector(along, a).setY(y), n = new THREE.Vector3().crossVectors(along, UP).normalize();
  const lines: [number, number, number, number][] = [[-0.4, 0.62, 0.32, 0.68], [-0.4, 0.62, -0.42, 0.02], [-0.3, 0.62, -0.28, 0.02], [0.3, 0.66, 0.28, 0.02], [0.2, 0.66, 0.18, 0.02], [0.32, 0.68, 0.52, 1.06], [0.52, 1.06, 0.72, 0.98], [0.5, 1.08, 0.42, 1.42], [0.46, 1.25, 0.6, 1.4]];
  for (const [ax, ay, bx, by] of lines) {
    const a = at(ax, ay), b = at(bx, by), k = Math.max(1, Math.round(a.distanceTo(b) / 0.09)), w = new THREE.Vector3(0, 0, 0).subVectors(b, a).cross(n).normalize().multiplyScalar(0.018);
    for (const s of [n, n.clone().negate()]) d.bright.quad([a.clone().sub(w), b.clone().sub(w), b.clone().add(w), a.clone().add(w)], s, WARM[1]);
    for (let i = 0; i <= k; i++) d.light(a.clone().lerp(b, i / k), WARM[i % 3]);
  }
}

/** Front garden, `at` measures from the front of the house. */
export function yard(d: DecorParts, p: Plan, at: At, from: number, width: number, depth: number, doorAt: number, along: THREE.Vector3) {
  if (p.flat || p.level < 2 || depth < 2) return;
  const left = doorAt > width / 2, x = from + (left ? width * 0.25 : width * 0.75), k = rand(p.seed + 8), o = at(x, 0, depth * 0.5);
  if (k < 0.6 || p.level === 3) tree(d, p, o.x, o.z, 1.5 + rand(p.seed + 9) * 0.9, 34);
  if (k > 0.5) reindeer(d, at(x + (left ? 1.1 : -1.1), 0, depth * 0.62), along);
}

/** Ornament on a street lamp. */
export function lampStar(d: DecorParts, x: number, y: number, k: number) {
  const a = rand(k) * Math.PI, dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), n = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
  for (const s of [1, -1]) star(d.bright, (u, v, o) => new THREE.Vector3(x, v, -y).addScaledVector(dir, u).addScaledVector(n, o), 0.42, 3.7, 0.3, 0.02 * s, n.clone().multiplyScalar(s));
  for (let i = 0; i < 9; i++) d.light(new THREE.Vector3(x, 3.1 + i * 0.13, -y).addScaledVector(dir, 0.09 + Math.sin(i * 1.4) * 0.04), WARM[i % 3]);
}

/** The big tree of a neighbourhood. */
export function squareTree(d: DecorParts, x: number, y: number) { tree(d, { level: 3, seed: 5, flat: false, colors: [...WARM, ...MIXED] }, x, -y, 9, 420); }

export function decorMaterials(night: boolean) {
  const dot = document.createElement("canvas");
  dot.width = dot.height = 32;
  const g = dot.getContext("2d")!, r = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(night ? 0.18 : 0.5, `rgba(255,255,255,${night ? 0.75 : 1})`); r.addColorStop(night ? 0.45 : 0.7, `rgba(255,255,255,${night ? 0.16 : 0})`); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 32, 32);
  const time = { value: 0 };
  // At night a wide glow, by day just little bulbs.
  const lights = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(dot), size: night ? 0.42 : 0.1, vertexColors: true, transparent: true, depthWrite: false, ...(night ? { blending: THREE.AdditiveBlending } : { alphaTest: 0.4 }) });
  if (night) lights.onBeforeCompile = (s) => {
    s.uniforms.time = time;
    s.vertexShader = `uniform float time;\n${s.vertexShader}`.replace("#include <color_vertex>", "#include <color_vertex>\n vColor *= 0.72 + 0.28 * sin(time * 2.4 + position.x * 7.0 + position.y * 11.0 + position.z * 5.0);");
  };
  const el = document.createElement("canvas");
  el.width = 512; el.height = 80;
  const b = el.getContext("2d")!;
  b.fillStyle = "#b3202a"; b.fillRect(0, 0, 512, 80);
  b.strokeStyle = "#ffd24f"; b.lineWidth = 5; b.strokeRect(7, 7, 498, 66);
  b.fillStyle = "#ffe9a8"; b.font = "700 44px Fredoka, Arial, sans-serif"; b.textAlign = "center"; b.textBaseline = "middle";
  b.fillText("Gelukkig Nieuwjaar!", 256, 42, 470);
  const text = new THREE.CanvasTexture(el);
  text.colorSpace = THREE.SRGBColorSpace;
  return {
    time, lights,
    solid: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
    bright: new THREE.MeshBasicMaterial({ vertexColors: true }),
    banner: new THREE.MeshLambertMaterial({ map: text, ...(night ? { emissive: "#ffffff", emissiveMap: text, emissiveIntensity: 0.35 } : {}) }),
  };
}
