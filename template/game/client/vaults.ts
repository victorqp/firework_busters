import * as THREE from "three";
import type { HouseParts } from "./houses.ts";
import { drawFace, type Face } from "./faces.ts";

/**
 * A hall under a row of thin concrete vaults, open at the front, such as an old hangar. `front` runs from left to right for who stands
 * before it, `deep` is how far it goes back. Signs hang in the glass of a vault. `floor`: the vaults that have a storey behind the glass.
 */
export interface Vaults { kind: "vaults"; name: string; at: [number, number]; building: string; front: [number, number, number, number]; deep: number; count: number; crown: number; valley: number; glass: number;
  floor: number[]; signs: [vault: number, along: number, up: number, wide: number, high: number, text: string, ink: string, back: string][]; doors: { side: "left" | "right"; open: [number, number][] }[]; }

const axes = (l: Vaults | Stand) => { const [ax, ay, bx, by] = l.front, len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len; return { ax, ay, ux, uy, nx: uy, ny: -ux, len }; };

/** Whether a place on the map is under the roof. */
export function under(l: Vaults | Stand, x: number, y: number, room = 0.8): boolean {
  const a = axes(l), s = (x - a.ax) * a.ux + (y - a.ay) * a.uy, d = -((x - a.ax) * a.nx + (y - a.ay) * a.ny);
  return s > -room && s < a.len + room && d > -room && d < l.deep + room;
}

/** The side walls that stop people: everything but the doors that stand open. */
export function vaultWalls(l: Vaults | Stand | Loose): [[number, number], [number, number]][] {
  if (l.kind === "loose") return l.solid ? l.faces.map((f) => [[f.at[0], f.at[1]], [f.at[2], f.at[3]]]) : [];
  if (l.kind === "stand") return [];
  const a = axes(l), at = (s: number, d: number): [number, number] => [a.ax + a.ux * s - a.nx * d, a.ay + a.uy * s - a.ny * d], out: [[number, number], [number, number]][] = [];
  for (const { side, open } of l.doors) { const s = side === "left" ? 0 : a.len; let from = 0; for (const [p, q] of [...open].sort((u, v) => u[0] - v[0])) { if (p > from) out.push([at(s, from), at(s, p)]); from = q; } if (from < l.deep) out.push([at(s, from), at(s, l.deep)]); }
  return out;
}

export function drawVaults(l: Vaults, parts: HouseParts, night: boolean) {
  const a = axes(l), wide = a.len / l.count, n = new THREE.Vector3(a.nx, 0, -a.ny), side = new THREE.Vector3(a.ux, 0, -a.uy), up = new THREE.Vector3(0, 1, 0);
  const at = (s: number, y: number, out: number) => new THREE.Vector3(a.ax + a.ux * s + a.nx * out, y, -(a.ay + a.uy * s + a.ny * out)), flat = (): [number, number] => [0, 0], uv = (p: THREE.Vector3): [number, number] => [(p.dot(side) + p.dot(n)) / 2, p.y / 2];
  const white = new THREE.Color("#e4e6e3"), shell = new THREE.Color("#b9bdbb"), inside = new THREE.Color("#8f9391"), dark = new THREE.Color(night ? "#5b4a34" : "#39434a"), bar = new THREE.Color("#dfe3e2"), f = parts.frames;
  const quad = (m: typeof f, p: THREE.Vector3[], nn: THREE.Vector3, c: THREE.Color, u = flat) => m.quad(p, nn, c, u);
  const rect = (m: typeof f, s: number, y: number, w: number, h: number, out: number, c: THREE.Color) => quad(m, [at(s, y, out), at(s + w, y, out), at(s + w, y + h, out), at(s, y + h, out)], n, c);
  const box = (s: number, y: number, w: number, h: number, back: number, out: number, c: THREE.Color) => {
    rect(f, s, y, w, h, out, c); quad(f, [at(s + w, y, back), at(s, y, back), at(s, y + h, back), at(s + w, y + h, back)], n.clone().negate(), c);
    for (const [e, k] of [[s, -1], [s + w, 1]]) quad(f, [at(e, y, back), at(e, y, out), at(e, y + h, out), at(e, y + h, back)], side.clone().multiplyScalar(k), c);
    quad(f, [at(s, y, back), at(s + w, y, back), at(s + w, y, out), at(s, y, out)], up.clone().negate(), c.clone().multiplyScalar(0.7)); quad(f, [at(s, y + h, back), at(s + w, y + h, back), at(s + w, y + h, out), at(s, y + h, out)], up, c);
  };
  /** Height of the shell, and of the arch of glass below it, across one vault. */
  const roof = (t: number) => l.valley + (l.crown - l.valley) * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
  const arch = (t: number) => l.glass + 1.1 + (l.crown - 0.45 - l.glass - 1.1) * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
  const N = 14;
  for (let v = 0; v < l.count; v++) {
    const s0 = v * wide, S = (t: number) => s0 + t * wide;
    for (let i = 0; i < N; i++) {
      const t = i / N, q = (i + 1) / N, slope = (roof(q) - roof(t)) / (wide / N), nn = up.clone().addScaledVector(side, -slope).normalize();
      quad(f, [at(S(t), roof(t), 0.5), at(S(q), roof(q), 0.5), at(S(q), roof(q), -l.deep), at(S(t), roof(t), -l.deep)], nn, shell);
      quad(f, [at(S(t), roof(t) - 0.22, 0.5), at(S(q), roof(q) - 0.22, 0.5), at(S(q), roof(q) - 0.22, -l.deep), at(S(t), roof(t) - 0.22, -l.deep)], nn.clone().negate(), inside);
      // The edge of the shell, and the white rib that follows the arch.
      quad(f, [at(S(t), roof(t) - 0.24, 0.5), at(S(q), roof(q) - 0.24, 0.5), at(S(q), roof(q), 0.5), at(S(t), roof(t), 0.5)], n, white);
      const inset = (u: number) => 0.035 + u * 0.93;
      quad(f, [at(S(inset(t)), arch(t), 0.12), at(S(inset(q)), arch(q), 0.12), at(S(q), roof(q) - 0.22, 0.12), at(S(t), roof(t) - 0.22, 0.12)], n, white);
      quad(f, [at(S(inset(t)), l.glass, 0), at(S(inset(q)), l.glass, 0), at(S(inset(q)), arch(q), 0), at(S(inset(t)), arch(t), 0)], n, dark);
      quad(f, [at(S(inset(q)), l.glass, -0.3), at(S(inset(t)), l.glass, -0.3), at(S(inset(t)), arch(t), -0.3), at(S(inset(q)), arch(q), -0.3)], n.clone().negate(), inside);
    }
    // Bars in the glass.
    for (let i = 1; i < 12; i++) { const t = i / 12; rect(f, S(0.035 + t * 0.93) - 0.035, l.glass, 0.07, arch(t) - l.glass, 0.03, bar); }
    for (const y of [1, 2, 3, 4]) { const lift = l.glass + y * 0.95; let i = 0; while (i < 50 && arch(i / 100) < lift) i++; if (i < 50) rect(f, S(0.035 + (i / 100) * 0.93), lift, wide * 0.93 * (1 - i / 50), 0.045, 0.03, bar); }
    box(S(0.03), l.glass - 0.28, wide * 0.94, 0.28, -0.4, 0.16, white);
    if (l.floor.includes(v)) {
      // A storey behind the glass: its edge, and glass with turquoise panels below it, further back.
      box(S(0.03), 3.1, wide * 0.94, l.glass - 3.38, -2.7, 0.05, new THREE.Color("#cfc9b4"));
      for (let i = 0; i < 5; i++) { const w = wide * 0.188; if (i % 2) rect(f, S(0.03) + i * w, 0, w * 0.35, 3.1, -2.5, new THREE.Color("#4fa08c")); parts.openings.add([[0, 0], [1, 0], [1, 1], [0, 1]].map(([p, q]) => at(S(0.03) + i * w + p * w * 0.97, q * 3, -2.55)), n, w * 0.97, 3, { across: 2, lit: night, seed: i + v * 7 }, new THREE.Color("#3a4044"), new THREE.Color(night ? "#ffdfae" : "#33424e"), white); }
    }
  }
  // Columns that widen into the ribs.
  for (let v = 0; v <= l.count; v++) { const s = Math.min(a.len - 0.3, Math.max(0.3, v * wide)); box(s - 0.3, 0, 0.6, l.valley, -0.45, 0.35, white); box(s - 0.55, l.valley - 1.2, 1.1, 1.0, -0.3, 0.3, white); for (let d = 8; d < l.deep; d += 8) box(s - 0.25, 0, 0.5, l.valley, -d - 0.25, -d + 0.25, inside); }
  for (const [v, s, y, w, h, text, ink, back] of l.signs) parts.signs.push({ text, color: ink, back, normal: n, corners: [at(v * wide + s, y, 0.1), at(v * wide + s + w, y, 0.1), at(v * wide + s + w, y + h, 0.1), at(v * wide + s, y + h, 0.1)] });
  // Tall sliding doors along the sides, with a band of light above them.
  const corner = (s: number, d: number): [number, number] => [a.ax + a.ux * s - a.nx * d, a.ay + a.uy * s - a.ny * d], grey = "#808a80";
  for (const { side: where, open } of l.doors) {
    const s = where === "left" ? 0 : a.len, p = corner(s, where === "left" ? l.deep : 0), q = corner(s, where === "left" ? 0 : l.deep), turn = (d: number) => (where === "left" ? l.deep - d : d), list: any[] = [];
    let from = 0; const spans: [number, number][] = []; for (const [o, e] of [...open].sort((u, v) => u[0] - v[0])) { if (o > from) spans.push([from, o]); from = e; } if (from < l.deep) spans.push([from, l.deep]);
    for (const [o, e] of spans) { const x = Math.min(turn(o), turn(e)), w = Math.abs(e - o), k = Math.max(1, Math.round(w / 4)); for (let i = 0; i < k; i++) list.push(["box", x + (i * w) / k + 0.03, 0, w / k - 0.06, l.valley - 1.6, i % 2 ? 0.12 : 0.04, grey, "plaster", -0.1]); }
    list.push(["box", 0, l.valley - 1.6, l.deep, 0.5, 0.3, "#c9ccc8", "plaster", -0.2], ["glass", 0, l.valley - 1.1, l.deep, 0.6, 14, 1], ["box", 0, l.valley - 0.5, l.deep, 0.5, 0.35, "#d5d8d4", "plaster", -0.2]);
    drawFace({ at: [...p, ...q], parts: list }, parts, night, 0, new THREE.Color("#4a5052"), new THREE.Color(grey));
  }
}

/** Boards, flags and the like that stand by themselves: faces without a building. */
export interface Loose { kind: "loose"; name: string; at: [number, number]; faces: Face[]; /** Whether one bumps into it. */ solid?: boolean }

/** Seats under a roof that curls over them from behind, such as at a football pitch. `front` is the side of the pitch. */
export interface Stand { kind: "stand"; name: string; at: [number, number]; building: string; front: [number, number, number, number]; deep: number; high: number; base: number }

export function drawStand(l: Stand, parts: HouseParts) {
  const a = axes(l), n = new THREE.Vector3(a.nx, 0, -a.ny), side = new THREE.Vector3(a.ux, 0, -a.uy), up = new THREE.Vector3(0, 1, 0), f = parts.frames, flat = (): [number, number] => [0, 0];
  const at = (s: number, y: number, out: number) => new THREE.Vector3(a.ax + a.ux * s + a.nx * out, y, -(a.ay + a.uy * s + a.ny * out)), shell = new THREE.Color("#a9adac"), inner = new THREE.Color("#c5c8c6"), seat = new THREE.Color("#8d9290");
  // Half an oval lying on its side, open to the pitch: from the back of the seats over the top to the edge of the roof.
  const N = 18, mid = l.base + (l.high - l.base) * 0.46, curve = (i: number, thin: number): [number, number] => { const k = -0.42 * Math.PI + (i / N) * 0.98 * Math.PI; return [-(l.deep * 0.5) - Math.cos(k) * (l.deep * 0.5 - thin) + Math.max(0, Math.sin(k)) ** 3 * l.deep * 0.55, mid + Math.sin(k) * ((l.high - l.base) * 0.54 - thin)]; };
  for (let i = 0; i < N; i++) for (const [thin, c, turn] of [[0, shell, 1], [0.4, inner, -1]] as [number, THREE.Color, number][]) {
    const [o, y] = curve(i, thin), [p, z] = curve(i + 1, thin), nn = n.clone().multiplyScalar(y - z).add(up.clone().multiplyScalar(p - o)).normalize().multiplyScalar(turn);
    f.quad([at(0, y, o), at(a.len, y, o), at(a.len, z, p), at(0, z, p)], nn, c, flat);
    if (thin) { const [oo, yy] = curve(i, 0), [pp, zz] = curve(i + 1, 0); for (const [s, k] of [[0, -1], [a.len, 1]]) f.quad([at(s, y, o), at(s, yy, oo), at(s, zz, pp), at(s, z, p)], side.clone().multiplyScalar(k), shell, flat); }
  }
  for (let i = 0; i < 9; i++) { const y = l.base - 1.6 + i * 0.55, o = -0.6 - i * 0.85; f.quad([at(0.3, y - 0.55, o), at(a.len - 0.3, y - 0.55, o), at(a.len - 0.3, y, o), at(0.3, y, o)], n, seat, flat); f.quad([at(0.3, y, o), at(a.len - 0.3, y, o), at(a.len - 0.3, y, o - 0.85), at(0.3, y, o - 0.85)], up, inner, flat); }
}
