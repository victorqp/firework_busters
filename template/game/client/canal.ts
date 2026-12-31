import * as THREE from "three";
import { Mesher, triangulate } from "./mesher.ts";
import { points } from "./world.ts";

const UP = new THREE.Vector3(0, 1, 0);
/** Water between quays: [rings, depth in cm, per edge 0 quay, 1 side of a bridge, 2 border of the map square]. */
export type Canal = [number[][], number, number[]];

/** Metres from the street down to the water. Some quays are lower than this, but then a canal looks like part of the road. */
export const drop = (cm: number) => Math.max(0.85, cm / 100);

/** Sunken water with brick quay walls, a stone rim, and arches where a bridge crosses. */
export function canals(list: Canal[], mats: { water: THREE.Material; brick: THREE.Material; stone: THREE.Material; dark: THREE.Material }) {
  const water = new Mesher(), brick = new Mesher(), stone = new Mesher(), dark = new Mesher(), group = new THREE.Group();
  for (const [flat, cm, sides] of list) {
    const depth = drop(cm), rings = flat.map((r) => points(r)), v = (x: number, y: number, h: number) => new THREE.Vector3(x, h, -y);
    triangulate(rings.map((r) => r.map(([x, y]) => v(x, y, -depth))), UP, (a, b, c) => water.tri(a, b, c, UP, (p) => [p.x, p.z]));
    let k = 0;
    for (const ring of rings) {
      // Which way is water: to the left of an outline that runs anticlockwise.
      const turn = Math.sign(ring.reduce((s, [x, y], i) => { const [u, w] = ring[(i + 1) % ring.length]; return s + x * w - u * y; }, 0)) || 1, into = ring === rings[0] ? turn : -turn;
      // A long bridge is a slab on piles; only short ones in an old town are brick arches.
      const first = k, span = ring.map(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % ring.length]; return sides[first + i] === 1 ? Math.hypot(bx - ax, by - ay) : 0; });
      const reach = (i: number) => { let sum = span[i]; for (const way of [1, -1]) for (let j = 1; j < ring.length; j++) { const l = span[(i + way * j + ring.length * j) % ring.length]; if (!l) break; sum += l; } return sum; };
      ring.forEach(([ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length], side = sides[k++], len = Math.hypot(bx - ax, by - ay);
        if (side === 2 || len < 0.03) return;
        const nx = (-(by - ay) / len) * into, ny = ((bx - ax) / len) * into, n = new THREE.Vector3(nx, 0, -ny);
        if (side === 1 && reach(i) > 15) {
          stone.quad([v(ax, ay, -0.42), v(bx, by, -0.42), v(bx, by, 0.05), v(ax, ay, 0.05)], n, undefined, (p) => [p.x + p.z, p.y]);
          const back = (x: number, y: number, h: number) => v(x - nx * 0.5, y - ny * 0.5, h);
          dark.quad([back(ax, ay, -depth - 0.1), back(bx, by, -depth - 0.1), back(bx, by, -0.42), back(ax, ay, -0.42)], n);
          return;
        }
        brick.quad([v(ax, ay, -depth - 0.1), v(bx, by, -depth - 0.1), v(bx, by, 0), v(ax, ay, 0)], n, undefined, (p) => [Math.hypot(p.x - ax, p.z + ay) / 2, p.y / 2]);
        // Natural stone on top, a hand's breadth over the water.
        const rim = (o: number, h: number, x: number, y: number) => v(x + nx * o, y + ny * o, h);
        stone.quad([rim(0.06, 0.035, ax, ay), rim(0.06, 0.035, bx, by), rim(-0.34, 0.035, bx, by), rim(-0.34, 0.035, ax, ay)], UP, undefined, (p) => [p.x, p.z]);
        stone.quad([rim(0.06, -0.16, ax, ay), rim(0.06, -0.16, bx, by), rim(0.06, 0.035, bx, by), rim(0.06, 0.035, ax, ay)], n);
        if (side === 1) {
          const half = Math.min(len / 2 - 0.35, 4.5), rise = depth - 0.28, mx = (ax + bx) / 2, my = (ay + by) / 2, ux = (bx - ax) / len, uy = (by - ay) / len;
          if (half < 0.6 || rise < 0.25) return;
          const at = (t: number): THREE.Vector3 => v(mx + ux * Math.cos(t) * half + nx * 0.03, my + uy * Math.cos(t) * half + ny * 0.03, -depth + Math.sin(t) * rise), mid = v(mx + nx * 0.03, my + ny * 0.03, -depth);
          for (let s = 0; s < 10; s++) dark.tri(mid, at((s * Math.PI) / 10), at(((s + 1) * Math.PI) / 10), n, () => [0, 0]);
        }
      });
    }
  }
  for (const [m, mat] of [[water, mats.water], [brick, mats.brick], [stone, mats.stone], [dark, mats.dark]] as const) if (m.pos.length) group.add(new THREE.Mesh(m.geometry(), mat));
  return group;
}
