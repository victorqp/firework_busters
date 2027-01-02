import * as THREE from "three";
import { Mesher } from "./mesher.ts";
import { points } from "./world.ts";

type P = [number, number];
/** Line, width and height in cm, and whether it has a gate. Made by template/pipeline/passages.py. */
export type Passage = [line: number[], wide: number, high: number, gate: number];

/** The two sides of a way through a building, as lines. */
function sides([flat, wide]: Passage): [P[], P[]] {
  const line = points(flat), half = wide / 200, at = (s: number) => line.map(([x, y], i): P => {
    const [ax, ay] = line[Math.max(0, i - 1)], [bx, by] = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(bx - ax, by - ay) || 1;
    return [x - ((by - ay) / l) * half * s, y + ((bx - ax) / l) * half * s];
  });
  return [at(1), at(-1)];
}
/** What stops somebody in there: both sides. A gate stands open. */
export function passageWalls(p: unknown): [P, P][] {
  const pass = p as Passage, [a, b] = sides(pass), out: [P, P][] = [];
  for (const s of [a, b]) for (let i = 0; i + 1 < s.length; i++) out.push([s[i], s[i + 1]]);
  return out;
}
/** A gate stands a little inside. */
function gateAt(pass: Passage): [P, P] {
  const [a, b] = sides(pass), t = Math.min(0.45, 0.8 / (Math.hypot(a[1][0] - a[0][0], a[1][1] - a[0][1]) || 1)), on = (s: P[]): P => [s[0][0] + (s[1][0] - s[0][0]) * t, s[0][1] + (s[1][1] - s[0][1]) * t];
  return [on(a), on(b)];
}

/** Sides and ceiling, a little darker than outside, and bars where it is closed. */
export function passage(pass: Passage, ground: (x: number, y: number) => number, brick: Mesher, plain: Mesher, bars: Mesher) {
  const [a, b] = sides(pass), high = pass[2] / 100, up = new THREE.Vector3(0, 1, 0), at = ([x, y]: P, h: number) => new THREE.Vector3(x, ground(x, y) + h, -y);
  const shade = new THREE.Color("#8d877d"), roof = new THREE.Color("#a7a299");
  for (let i = 0; i + 1 < a.length; i++) {
    for (const [s, turn] of [[a, 1], [b, -1]] as [P[], number][]) {
      const [p, q] = [s[i], s[i + 1]], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, n = new THREE.Vector3(((q[1] - p[1]) / l) * turn, 0, ((q[0] - p[0]) / l) * turn);
      brick.quad([at(p, -0.1), at(q, -0.1), at(q, high), at(p, high)], n, undefined, (w) => [Math.hypot(w.x - p[0], w.z + p[1]) / 2, w.y / 2]);
    }
    plain.quad([at(a[i], high), at(a[i + 1], high), at(b[i + 1], high), at(b[i], high)], up.clone().negate(), roof);
  }
  // A strip of concrete over the opening, where the wall above rests on it.
  for (const i of [0, a.length - 1]) {
    const j = i ? i - 1 : 1, l = Math.hypot(a[i][0] - a[j][0], a[i][1] - a[j][1]) || 1, n = new THREE.Vector3((a[i][0] - a[j][0]) / l, 0, -(a[i][1] - a[j][1]) / l), out = (p: P, h: number) => at(p, h).addScaledVector(n, 0.03);
    plain.quad([out(a[i], high), out(b[i], high), out(b[i], high + 0.16), out(a[i], high + 0.16)], n, shade);
  }
  if (pass[3]) {
    // Two tall leaves of iron bars, folded back against the sides.
    const [p, q] = gateAt(pass), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l, h = Math.min(high - 0.1, 2.3), leaf = l / 2;
    const [e] = points(pass[0]), [fx, fy] = points(pass[0])[1] ?? e, d = Math.hypot(fx - e[0], fy - e[1]) || 1, inx = (fx - e[0]) / d, iny = (fy - e[1]) / d;
    for (const [x, y, s] of [[...p, 1], [...q, -1]] as [number, number, number][]) {
      const end: P = [x + ux * s * leaf * 0.12 + inx * leaf, y + uy * s * leaf * 0.12 + iny * leaf], n = new THREE.Vector3((end[1] - y) / leaf, 0, (end[0] - x) / leaf);
      for (const f of [1, -1]) bars.quad([at([x, y], 0), at(end, 0), at(end, h), at([x, y], h)], n.clone().multiplyScalar(f), undefined, (w) => [Math.hypot(w.x - x, w.z + y) * 1.2, w.y / h]);
    }
  }
}
