import * as THREE from "three";
import { Mesher } from "./mesher.ts";
import { rand } from "./textures.ts";

/** A berth with somebody living on it: x, y, direction in degrees, length and width in centimetres. */
export type Berth = [number, number, number, number, number];

const col = (s: string) => new THREE.Color(s);
const HULLS = ["#1f2a35", "#2b2f33", "#3a2622", "#1f3a33", "#22304f"].map(col), ARKS = ["#6f4a33", "#8b8f8c", "#3f4f45", "#a89a80", "#4a5866", "#7a3f34"].map(col);
const CONCRETE = col("#7d7c76"), ROOF = col("#4a4b4c"), DECK = col("#6a5642"), TRIM = col("#e9e6dc"), GLASS = col("#25323d"), GLOW = ["#ffcf85", "#ffdca0", "#f6bd6a"].map(col), PLANTS = ["#3f6a3a", "#577d45"].map(col);

/**
 * Houseboats. Long ones are old barges with a pointed bow and a wheelhouse, the others are arks: a house on a
 * concrete tray. `level` gives the height of the water.
 */
export function boats(list: Berth[], level: (x: number, y: number) => number, night: boolean, solid: Mesher, lit: Mesher) {
  for (const [cx, cy, deg, cmLong, cmWide] of list) {
    const x0 = cx / 100, y0 = cy / 100, a = (deg * Math.PI) / 180, long = cmLong / 100, wide = cmWide / 100, sea = level(x0, y0), key = Math.round(cx * 3 + cy * 7), pick = (from: THREE.Color[], n: number) => from[Math.floor(rand(key + n) * from.length)];
    const at = (l: number, w: number, h: number) => new THREE.Vector3(x0 + Math.cos(a) * l - Math.sin(a) * w, sea + h, -(y0 + Math.sin(a) * l + Math.cos(a) * w));
    /** Upright walls around an outline, with a flat top. */
    const block = (outline: [number, number][], from: number, to: number, side: THREE.Color, top: THREE.Color) => {
      outline.forEach(([l, w], i) => {
        const [m, v] = outline[(i + 1) % outline.length], p = at(l, w, from), q = at(m, v, from), n = new THREE.Vector3(-(q.z - p.z), 0, q.x - p.x).normalize(), out = p.clone().add(q).multiplyScalar(0.5).sub(at(0, 0, from));
        if (n.dot(out) < 0) n.negate();
        solid.quad([p, q, at(m, v, to), at(l, w, to)], n, side);
      });
      for (let i = 1; i + 1 < outline.length; i++) solid.tri(at(...outline[0], to), at(...outline[i], to), at(...outline[i + 1], to), new THREE.Vector3(0, 1, 0), () => [0, 0], top);
    };
    const oblong = (l0: number, l1: number, w: number): [number, number][] => [[l0, -w], [l1, -w], [l1, w], [l0, w]];
    /** Windows along both long sides of a cabin, some of them with the light on. */
    const windows = (l0: number, l1: number, w: number, low: number, high: number, each: number) => {
      const n = Math.max(1, Math.floor((l1 - l0) / each)), step = (l1 - l0) / n;
      for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
        const s = l0 + step * (i + 0.22), e = l0 + step * (i + 0.78), on = night && rand(key + i * 5 + side) < 0.55, out = new THREE.Vector3(-Math.sin(a) * side, 0, -Math.cos(a) * side), face = (o: number, g: number) => [at(s - g, (w + o) * side, low - g), at(e + g, (w + o) * side, low - g), at(e + g, (w + o) * side, high + g), at(s - g, (w + o) * side, high + g)];
        solid.quad(face(0.02, 0.07), out, TRIM);
        (on ? lit : solid).quad(face(0.04, 0), out, on ? GLOW[(i + key) % 3] : GLASS);
      }
    };
    const w = wide / 2, l = long / 2;
    if (long > 17 && wide / long < 0.32) {
      const hull = pick(HULLS, 1), bow = Math.min(3.2, long * 0.14);
      block([[-l, -w * 0.55], [-l + bow * 0.5, -w], [l - bow, -w], [l, 0], [l - bow, w], [-l + bow * 0.5, w], [-l, w * 0.55]], -0.3, 0.85, hull, DECK);
      const c0 = -l * 0.42, c1 = l * 0.7, cw = w * 0.76;
      block(oblong(c0, c1, cw), 0.85, 1.75, pick(ARKS, 2), ROOF);
      windows(c0 + 0.3, c1 - 0.3, cw, 1.1, 1.5, 2.3);
      block(oblong(-l * 0.72, -l * 0.5, w * 0.62), 0.85, 2.75, TRIM, ROOF);
      windows(-l * 0.71, -l * 0.51, w * 0.62, 1.75, 2.45, 3);
    } else {
      block(oblong(-l, l, w), -0.3, 0.45, CONCRETE, DECK);
      const deck = Math.min(1.6, long * 0.12), h = 2.5 + rand(key + 4) * 0.35;
      block(oblong(-l + 0.25, l - deck, w - 0.25), 0.45, h, pick(ARKS, 3), ROOF);
      windows(-l + 0.5, l - deck - 0.25, w - 0.25, 1.05, 2, 2.2);
      // Plants on the deck, as everywhere.
      for (const side of [-0.5, 0.5]) block(oblong(l - deck * 0.7, l - deck * 0.25, 0.3).map(([p, q]): [number, number] => [p, q + side * w]), 0.45, 1.05, pick(PLANTS, side * 2 + 8), PLANTS[1]);
    }
  }
}
