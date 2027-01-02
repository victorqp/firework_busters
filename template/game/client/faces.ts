import * as THREE from "three";
import type { HouseParts, Material } from "./houses.ts";
import type { Mesher } from "./mesher.ts";

/**
 * Walls of shops, schools and other large buildings as they were measured in street photos. A face is a line along the ground, from
 * left to right for who looks at it, in metres; its parts are [kind, along, up, wide, high, ...more]:
 *   fill  colour, material        a piece of wall of another colour
 *   glass across, rows, depth     a window; depth 1 lies far back between piers, as under a shop
 *   box   out, colour, material   sticks out: a pier, a band, a balcony of brick
 *   rail  out, colour             a balcony with bars
 *   pane  out                     a balcony with a sheet of glass
 *   sign  text, ink, back, out    words on a board; without a back loose letters
 *   disc  colour, out             a round plate, as high as it is wide
 *   awning colour                 a sun blind
 *   door  colour
 *   under colour                  a dark open space, such as the way into a car park
 */
export type FacePart = [kind: string, x: number, y: number, w: number, h: number, ...more: (string | number)[]];
export interface Face { at: [number, number, number, number]; parts: FacePart[] }

const line = (f: Face) => { const [ax, ay, bx, by] = f.at, len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len; return { ax, ay, ux, uy, nx: uy, ny: -ux, len }; };

/** Whether a wall from p to q (map coordinates), looking along n, lies behind one of the faces: then that decides what it looks like. */
export function behind(faces: Face[], p: [number, number], q: [number, number], n: [number, number]): boolean {
  return faces.some((f) => {
    const l = line(f); if (n[0] * l.nx + n[1] * l.ny < 0.94) return false;
    const at = ([x, y]: [number, number]) => [(x - l.ax) * l.ux + (y - l.ay) * l.uy, (x - l.ax) * l.nx + (y - l.ay) * l.ny], [a, d] = at(p), [b, e] = at(q);
    return Math.max(Math.abs(d), Math.abs(e)) < 2.6 && Math.min(Math.max(a, b), l.len + 0.5) - Math.max(Math.min(a, b), -0.5) > 0.5 * Math.abs(b - a);
  });
}

const PANE = ["#3a4954", "#33424e", "#465560", "#3f505c"].map((c) => new THREE.Color(c)), LIT = ["#ffcf8a", "#ffdfae", "#fff0d6"].map((c) => new THREE.Color(c));

export function drawFace(f: Face, parts: HouseParts, night: boolean, ground: number, frame: THREE.Color, wall: THREE.Color) {
  const l = line(f), n = new THREE.Vector3(l.nx, 0, -l.ny), side = new THREE.Vector3(l.ux, 0, -l.uy), up = new THREE.Vector3(0, 1, 0), down = new THREE.Vector3(0, -1, 0);
  // A little before the wall itself, which was not surveyed to the centimetre.
  const at = (a: number, y: number, out: number) => new THREE.Vector3(l.ax + l.ux * a + l.nx * (out + 0.05), ground + y, -(l.ay + l.uy * a + l.ny * (out + 0.05)));
  const uv = (p: THREE.Vector3): [number, number] => [(p.dot(side) + p.dot(n)) / 2, p.y / 2], col = (c: string | number | undefined, other: string) => new THREE.Color(String(c ?? other));
  const rect = (m: Mesher, a: number, y: number, w: number, h: number, out: number, c: THREE.Color) => m.quad([at(a, y, out), at(a + w, y, out), at(a + w, y + h, out), at(a, y + h, out)], n, c, uv);
  const box = (m: Mesher, a: number, y: number, w: number, h: number, out: number, c: THREE.Color, back = 0) => {
    rect(m, a, y, w, h, out, c);
    for (const [e, s] of [[a, -1], [a + w, 1]]) m.quad([at(e, y, back), at(e, y, out), at(e, y + h, out), at(e, y + h, back)], side.clone().multiplyScalar(s), c, uv);
    m.quad([at(a, y + h, back), at(a + w, y + h, back), at(a + w, y + h, out), at(a, y + h, out)], up, c, uv);
    m.quad([at(a, y, back), at(a + w, y, back), at(a + w, y, out), at(a, y, out)], down, c.clone().multiplyScalar(0.72), uv);
  };
  const mesh = (m: string | number | undefined) => parts.walls[(m && m in parts.walls ? m : "plaster") as Material];
  f.parts.forEach(([kind, x, y, w, h, ...more], i) => {
    const luck = Math.abs(Math.sin(i * 12.9898 + l.ax * 7.13 + l.ay * 3.7) * 43758.5453) % 1;
    if (kind === "fill") rect(mesh(more[1]), x, y, w, h, Number(more[2] ?? 0.012), col(more[0], "#888888"));
    else if (kind === "glass") {
      const deep = Number(more[2] ?? 0) > 0, lit = night && (deep || luck < 0.4), z = Number(more[3] ?? 0.02);
      parts.openings.add([at(x, y, z), at(x + w, y, z), at(x + w, y + h, z), at(x, y + h, z)], n, w, h, { across: Number(more[0] ?? 1) + (deep ? 50 : 0), rows: Number(more[1] ?? 1), lit, cloth: 0, seed: i + Math.floor(luck * 50) },
        more[4] ? col(more[4], "#dddddd") : frame, lit ? LIT[i % LIT.length] : PANE[Math.floor(luck * PANE.length)], wall);
    } else if (kind === "box") box(mesh(more[2]), x, y, w, h, Number(more[0] ?? 0.3), more[1] === "wall" ? wall : col(more[1], "#888888"), Number(more[3] ?? 0));
    else if (kind === "rail" || kind === "pane") {
      const out = Number(more[0] ?? 1.1), c = kind === "rail" ? col(more[1], "#4a4f52") : new THREE.Color("#b9c2c4");
      box(parts.frames, x, y - 0.2, w, 0.2, out, new THREE.Color("#b7b4ac"));
      if (kind === "pane") { for (const o of [out]) rect(parts.glass, x, y + 0.06, w, h - 0.06, o, new THREE.Color("#9db3b8")); for (const e of [x, x + w]) parts.glass.quad([at(e, y, 0), at(e, y, out), at(e, y + h, out), at(e, y + h, 0)], side.clone().multiplyScalar(e > x ? 1 : -1), new THREE.Color("#8fa6ac")); }
      else {
        for (let q = 0; q <= w; q += 0.14) rect(parts.frames, x + Math.min(q, w - 0.03), y, 0.03, h, out, c);
        for (const e of [x, x + w]) for (let q = 0.1; q < out; q += 0.14) parts.frames.quad([at(e, y, q), at(e, y, q + 0.03), at(e, y + h, q + 0.03), at(e, y + h, q)], side.clone().multiplyScalar(e > x ? 1 : -1), c);
      }
      box(parts.frames, x, y + h - 0.05, w, 0.05, out + 0.01, c, out - 0.04);
    } else if (kind === "sign") {
      const z = Number(more[3] ?? 0.14), back = more[2] ? String(more[2]) : "";
      if (back) box(parts.frames, x - 0.03, y - 0.03, w + 0.06, h + 0.06, z - 0.01, col(back, "#222222"));
      parts.signs.push({ text: String(more[0]), color: String(more[1] ?? "#ffffff"), back: back || "#" + wall.getHexString(), normal: n, corners: [at(x, y, z), at(x + w, y, z), at(x + w, y + h, z), at(x, y + h, z)] });
    } else if (kind === "disc") {
      const z = Number(more[1] ?? 0.2), r = w / 2, c = col(more[0], "#ffffff"), m = new THREE.Vector2(x + r, y + r), turn = (k: number) => at(m.x + Math.cos(k) * r, m.y + Math.sin(k) * r, z);
      for (let k = 0; k < 24; k++) parts.frames.tri(at(m.x, m.y, z), turn((k / 12) * Math.PI), turn(((k + 1) / 12) * Math.PI), n, () => [0, 0], c);
    } else if (kind === "awning") {
      const c = col(more[0], "#d9cfae"), out = Number(more[1] ?? 1), slope = n.clone().multiplyScalar(h).add(up.clone().multiplyScalar(out)).normalize();
      parts.decor.solid.quad([at(x, y, out), at(x + w, y, out), at(x + w, y + h, 0.05), at(x, y + h, 0.05)], slope, c);
    } else if (kind === "door") parts.openings.add([at(x, y, 0.02), at(x + w, y, 0.02), at(x + w, y + h, 0.02), at(x, y + h, 0.02)], n, w, h, { door: true, lit: night, seed: i }, frame, col(more[0], "#5a2f2a"), wall);
    else if (kind === "under") rect(parts.frames, x, y, w, h, 0.015, col(more[0], night ? "#0c0e10" : "#22262a"));
  });
}
