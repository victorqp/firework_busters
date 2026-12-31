import * as THREE from "three";
import { insideRing, type Pt } from "../shared/places.ts";
import { Mesher, cutLevel, newell, triangulate } from "./mesher.ts";
import * as decor from "./decor.ts";
import { writeNumber } from "./lettering.ts";
import { rand } from "./textures.ts";
import type { Building, World } from "./world.ts";
import { FRONT_HEIGHT, storefront, type Front, type Kind, type Sign } from "./storefront.ts";

export const MATERIALS = ["brick", "plaster", "shingle", "boards", "timber"] as const;
export type Material = (typeof MATERIALS)[number];

/** Geometry of one map chunk's buildings, sorted by what it is made of. */
export class HouseParts {
  walls = Object.fromEntries(MATERIALS.map((m) => [m, new Mesher()])) as Record<Material, Mesher>;
  roofs = new Mesher();
  frames = new Mesher();
  /** Dark panes, and at night the ones with a light on. */
  glass = new Mesher();
  lit = new Mesher();
  numbers = new Mesher();
  decor = new decor.DecorParts();
  /** Lawns, paths and hedges of front gardens, and where bushes go: x, y, height, radius. */
  lawn = new Mesher();
  path = new Mesher();
  hedge = new Mesher();
  bushes: [number, number, number, number][] = [];
  signs: Sign[] = [];
}

/** Hand-made brick of the old towns: browns, purples and greys, now and then painted white. */
const OLD_BRICKS = ["#6e4636", "#7a5040", "#5c3c34", "#84604c", "#6a4a44", "#8f7058", "#54403a", "#d8d2c4"];
const BRICKS = ["#6b4a3e", "#7d5444", "#8f6a55", "#a58a72", "#b9a78f", "#5a4a45", "#cfc8ba", "#9a5b45"];
const PANES = ["#33424e", "#3f505c", "#4a5862"].map((c) => new THREE.Color(c)), CURTAIN = ["#efece4", "#e4ddd0", "#d9dcdc", "#c9b9a4"].map((c) => new THREE.Color(c)), REVEAL = new THREE.Color("#1b2026"), LEDGE = new THREE.Color("#b9b4a9"), SILL = 0.045, STOREY = 2.9, CLAD = 6.5, ATTIC = new THREE.Color("#4a4b4e");
const GLOW = ["#ffcf8a", "#ffdfae", "#f5bd74", "#fff0d6"].map((c) => new THREE.Color(c));

export function house(b: Building, world: World, parts: HouseParts, night: boolean, plain: Mesher | null, block: (a: THREE.Vector3, b: THREE.Vector3) => void) {
  const v: THREE.Vector3[] = [];
  for (let i = 0; i < b.v.length; i += 3) v.push(new THREE.Vector3((b.o[0] + b.v[i]) / 100, b.v[i + 2] / 100, -(b.o[1] + b.v[i + 1]) / 100));
  const top = Math.max(...v.map((p) => p.y)), seed = b.o[0] * 3 + b.o[1];
  const shade = (k: number, other: string) => new THREE.Color(world.palette[b.c[k]] ?? other);
  const style = world.styles[b.s];
  let wall = shade(0, BRICKS[Math.floor(rand(b.y * 131 + Math.round(b.o[0] / 15000) * 7 + Math.round(b.o[1] / 15000) * 13) * BRICKS.length)]);
  if (b.y > 1000 && b.y < 1925 && b.c[0] < 0) wall = new THREE.Color(OLD_BRICKS[Math.floor(rand(seed + 21) * OLD_BRICKS.length)]);
  let base = b.c[1] < 0 ? wall : shade(1, ""), material: Material = "brick", baseMaterial: Material = "brick";
  let frame = new THREE.Color("#e6e4de"), door = new THREE.Color(["#4a3a34", "#3a4650", "#7a2f26", "#e2e0da"][Math.floor(rand(seed + 3) * 4)]);
  if (style) {
    wall = new THREE.Color(style.wall);
    material = style.material;
    base = style.base ? new THREE.Color(style.base) : wall;
    baseMaterial = style.baseMaterial ?? material;
    frame = new THREE.Color(style.frame);
    door = new THREE.Color(style.door);
  }
  // Slight differences between neighbours, as in real brickwork.
  const tint = 0.96 + rand(seed + 9) * 0.08;
  wall = wall.clone().multiplyScalar(tint);
  base = base.clone().multiplyScalar(tint);

  // Only homes are dressed up; an office or a hall has no tree in the window.
  // Before the war houses were narrower and higher, with tall sash windows.
  const under = wall.clone().multiplyScalar(0.62);
  const aged = b.y > 1000 && b.y < 1925 && top > 4;
  const use = b.t ?? 0, party = use ? { ...decor.plan(b), level: 0 } : decor.plan(b);
  let shops: Front[] = [];
  const front = b.w[b.d]?.[0].map((i) => v[i]), facing = front ? newell(front) : null;
  b.w.forEach((face, k) => {
    const rings = face.map((r) => r.map((i) => v[i])), n = newell(rings[0]), len = Math.hypot(n.x, n.z) || 1;
    const ux = n.z / len, uz = -n.x / len, along = (p: THREE.Vector3) => p.x * ux + p.z * uz;
    const low = Math.min(...rings[0].map((p) => p.y)), high = Math.max(...rings[0].map((p) => p.y));
    if (low < 1.5) {
      // Whatever is no higher than a step does not stop anybody.
      const ends = high > 0.8 ? rings[0].filter((p) => p.y < 1.5) : [];
      for (let i = 0; i + 1 < ends.length; i++) block(ends[i], ends[i + 1]);
    }
    const uv = (p: THREE.Vector3): [number, number] => [along(p) / 2, p.y / 2];
    if (plain) { triangulate(rings, n, (p, q, r) => plain.tri(p, q, r, n, (w) => [w.x + w.z, w.y / 1.6])); return; }
    const emit = (part: THREE.Vector3[][], c: THREE.Color, m: Material) => triangulate(part, n, (p, q, r) => parts.walls[m].tri(p, q, r, n, uv, c));
    if (rings.length === 1 && (base !== wall || baseMaterial !== material) && low < 1 && high > STOREY + 0.5) {
      emit([cutLevel(rings[0], STOREY - 0.1, true)], base, baseMaterial);
      const upper = cutLevel(rings[0], STOREY - 0.1, false);
      if (material === "shingle" && high > CLAD + 0.6) {
        // The cladding only covers the first floor; a dark attic storey sits on top of it.
        emit([cutLevel(upper, CLAD, true)], wall, material);
        emit([cutLevel(upper, CLAD, false)], ATTIC, "boards");
      } else emit([upper], wall, material);
    } else emit(rings, high <= STOREY + 0.5 ? base : wall, high <= STOREY + 0.5 ? baseMaterial : material);
    const places = (b.p ?? []).filter((p) => p[0] === k);
    if (places.length) {
      const o = rings[0][0], oa = along(o), at = (a: number, y: number, out: number) => new THREE.Vector3(o.x + (a - oa) * ux + n.x * out, y, o.z + (a - oa) * uz + n.z * out);
      shops = places.map(([, x, y, w, kind, name]): Front => ({ from: (x / 100) * ux - (y / 100) * uz - w / 200, width: w / 100, kind: kind as Kind, name }));
      shops.forEach((f, i) => storefront(parts, at, n, Math.max(0, low), high, f, seed + k * 31 + i * 7, night));
    } else shops = [];
    if (b.e[k] && top > 3.6 && Math.abs(n.y) < 0.2) openings(rings[0], n, along, ux, uz, low, high, k === b.d ? "front" : (facing && Math.abs(facing.dot(n)) > 0.7) || (top > 15 && use === 0) ? "back" : "side", seed + k * 17);
  });
  const flat = shade(3, "#77777a"), tile = shade(2, rand(seed + 1) > 0.25 ? "#3f3f43" : "#8a4a38");
  for (const face of b.r) {
    const rings = face.map((r) => r.map((i) => v[i])), n = newell(rings[0]);
    // Tiles run along the slope; a flat roof is felt or gravel and has none.
    const side = new THREE.Vector3(n.z, 0, -n.x).normalize(), steep = Math.max(0.2, Math.hypot(n.x, n.z));
    if (n.y > 0.97) triangulate(rings, n, (p, q, r) => parts.walls.plaster.tri(p, q, r, n, (w) => [w.x / 2, w.z / 2], flat));
    else triangulate(rings, n, (p, q, r) => parts.roofs.tri(p, q, r, n, (w) => [w.dot(side) / 2, w.y / steep / 2], tile));
  }

  if (front && facing && b.g > 0) garden(front, facing);
  if (front && facing) decor.eaves(parts.decor, party, front, facing);

  /** Where the door is, measured along a front from its left end. */
  function doorAt(unit: number, s: number) { return rand(s + 5) > 0.5 ? unit - 1.45 : 0.45; }

  function garden(ring: THREE.Vector3[], n: THREE.Vector3) {
    const len = Math.hypot(n.x, n.z) || 1, ux = n.z / len, uz = -n.x / len, along = (p: THREE.Vector3) => p.x * ux + p.z * uz;
    const o = ring[0], oa = along(o), from = Math.min(...ring.map(along)), width = Math.max(...ring.map(along)) - from, depth = b.g / 100, up = new THREE.Vector3(0, 1, 0);
    if (width < 3) return;
    const at = (a: number, out: number, y: number) => new THREE.Vector3(o.x + (a - oa) * ux + n.x * out, y, o.z + (a - oa) * uz + n.z * out);
    const flat = (m: Mesher, a: number, w: number, out0: number, out1: number, y: number) => m.quad([at(a, out0, y), at(a + w, out0, y), at(a + w, out1, y), at(a, out1, y)], up, undefined, (p) => [p.x, p.z]);
    const units = Math.max(1, Math.round(width / 5.4)), unit = width / units, s = seed + b.d * 17;
    decor.yard(parts.decor, party, (p, y, out) => at(p, out, y), from, unit, depth, doorAt(unit, s) + 0.5, new THREE.Vector3(ux, 0, uz));
    for (let i = 0; i < units; i++) {
      const a = from + i * unit, door = a + doorAt(unit, s), k = s + i * 53, green = rand(k + 1);
      // A third of the gardens is paved over, as is common in rows like these.
      flat(green > 0.35 ? parts.lawn : parts.path, a, unit, 0.02, depth, 0.03);
      flat(parts.path, door - 0.15, 1.3, 0.02, depth, 0.045);
      const spans = [[a + 0.1, door - 0.25], [door + 1.25, a + unit - 0.1]].filter(([p, q]) => q - p > 0.6);
      if (rand(k + 2) > 0.4 && depth > 1.4) for (const [p, q] of spans) {
        const h = 0.55 + rand(k + 3) * 0.45, d0 = depth - 0.45, d1 = depth - 0.05;
        const c = (w: number, out: number, y: number) => at(w, out, y), wall = (x: THREE.Vector3, y: THREE.Vector3, m: THREE.Vector3) => parts.hedge.quad([x, y, y.clone().setY(h), x.clone().setY(h)], m, undefined, (v) => [along(v) / 1.2 + v.dot(n) / 1.2, v.y / 1.2]);
        const side = new THREE.Vector3(ux, 0, uz);
        wall(c(p, d1, 0), c(q, d1, 0), n); wall(c(p, d0, 0), c(q, d0, 0), n.clone().negate());
        wall(c(p, d0, 0), c(p, d1, 0), side.clone().negate()); wall(c(q, d0, 0), c(q, d1, 0), side);
        parts.hedge.quad([c(p, d0, h), c(q, d0, h), c(q, d1, h), c(p, d1, h)], up, undefined, (v) => [v.x / 1.2, v.z / 1.2]);
      }
      if (green > 0.35) for (const [p, q] of spans) for (let j = 0; j < Math.min(4, (q - p) * depth / 3); j++) {
        const pos = at(p + rand(k + j * 7 + 4) * (q - p), 0.5 + rand(k + j * 7 + 5) * Math.max(0.1, depth - 1.2), 0);
        parts.bushes.push([pos.x, -pos.z, 0.35 + rand(k + j * 7 + 6) * 0.75, 0.3 + rand(k + j * 7 + 8) * 0.35]);
      }
    }
  }

  function openings(ring: THREE.Vector3[], n: THREE.Vector3, along: (p: THREE.Vector3) => number, ux: number, uz: number, low: number, high: number, side: "front" | "back" | "side", s: number) {
    const flatRing = ring.map((p) => [along(p), p.y] as Pt), from = Math.min(...flatRing.map((p) => p[0])), width = Math.max(...flatRing.map((p) => p[0])) - from;
    if (width < 1.6 || high - low < 2.2) return;
    if (top > 15 && width < 3.7) return; // a fin or the side of a stack of balconies
    const o = ring[0], oa = along(o);
    const at = (a: number, y: number, out: number) => new THREE.Vector3(o.x + (a - oa) * ux + n.x * out, y, o.z + (a - oa) * uz + n.z * out);
    const rect = (m: Mesher, a: number, y: number, w: number, h: number, out: number, c: THREE.Color) => m.quad([at(a, y, out), at(a + w, y, out), at(a + w, y + h, out), at(a, y + h, out)], n, c);
    const pane = (a: number, y: number, w: number, h: number, split: number, key: number) => {
      // Every corner has to lie on the wall, also below a sloping roof.
      if (![[a - 0.15, y - 0.1], [a + w + 0.15, y - 0.1], [a + w + 0.15, y + h + 0.2], [a - 0.15, y + h + 0.2]].every((c) => insideRing(c as Pt, flatRing))) return false;
      rect(parts.frames, a - 0.07, y - 0.07, w + 0.14, h + 0.14, SILL, frame);
      const on = night && rand(key * 7 + 1) < 0.42, sheet = on ? parts.lit : parts.glass, c = on ? GLOW[Math.floor(rand(key + 2) * GLOW.length)] : PANES[Math.floor(rand(key + 6) * PANES.length)];
      for (let i = 0; i < split; i++) rect(sheet, a + (i * w) / split + (i ? 0.03 : 0), y, w / split - (i ? 0.03 : 0) - (i < split - 1 ? 0.03 : 0), h, SILL + 0.035, c);
      // The wall throws a shadow into the opening, from above and from the side of the sun, and the sill one below it.
      // A window with the light on shines on its own sill instead.
      if (on) {
        rect(parts.lit, a - 0.1, y - 0.15, w + 0.2, 0.08, SILL + 0.03, c.clone().multiplyScalar(0.5));
        rect(parts.lit, a - 0.06, y - 0.4, w + 0.12, 0.25, 0.012, wall.clone().multiply(c).multiplyScalar(0.42));
        rect(parts.frames, a, y + h - Math.min(0.1, h * 0.1), w, Math.min(0.1, h * 0.1), SILL + 0.055, REVEAL);
      } else {
        rect(parts.frames, a, y + h - Math.min(0.16, h * 0.14), w, Math.min(0.16, h * 0.14), SILL + 0.055, REVEAL);
        rect(parts.frames, a, y, 0.07, h, SILL + 0.055, REVEAL);
        rect(parts.frames, a - 0.12, y - 0.15, w + 0.24, 0.08, SILL + 0.03, LEDGE);
        rect(parts.frames, a - 0.1, y - 0.27, w + 0.2, 0.12, 0.012, under);
      }
      // Behind some windows hang curtains or a blind; they show through the glass.
      if (!on && w > 0.6 && h > 1) {
        const r = rand(key * 3 + 8), cloth = CURTAIN[Math.floor(rand(key + 9) * CURTAIN.length)], pw = w / split;
        if (r < 0.2) for (let i = 0; i < split; i += Math.max(1, split - 1)) rect(sheet, a + i * pw + (i ? pw * 0.62 : 0.02), y + 0.02, pw * 0.36, h - 0.04, SILL + 0.05, cloth);
        else if (r < 0.32) rect(sheet, a + 0.02, y + h * 0.55, w - 0.04, h * 0.45 - 0.02, SILL + 0.05, cloth);
      }
      return true;
    };
    // Behind a shop front there are no living room windows.
    const taken = (a: number, y: number, w: number) => y < FRONT_HEIGHT && shops.some((f) => a + w > f.from - 0.2 && a < f.from + f.width + 0.2);
    if (use === 9) return church();
    if (use && use !== 8 && !(aged && use !== 3)) return works();
    if (aged) return sashes();
    const first = low < 1 ? 0 : Math.ceil((low - 0.4) / STOREY), floors = Math.floor((high + 0.35) / STOREY);
    for (let f = first; f < Math.max(first + 1, floors); f++) {
      const y = f * STOREY, key = s + f * 101;
      if (side === "side") {
        if (rand(key) < 0.6 && width > 3) pane(from + width * (0.3 + rand(key + 1) * 0.3), y + 1, 0.9, 1.2, 1, key);
        continue;
      }
      const units = Math.max(1, Math.round(width / (use === 8 ? 3.4 : 5.4))), unit = width / units;
      for (let i = 0; i < units; i++) {
        const a = from + i * unit, kk = key + i * 31;
        if (taken(a, y, unit)) continue;
        if (f === 0 && low < 0.8) {
          if (side === "front") {
            const flip = rand(s + 5) > 0.5, dw = 1, da = a + doorAt(unit, s);
            if (unit > 3 || i === 0) { rect(parts.frames, da - 0.07, low, dw + 0.14, 2.42, SILL, frame); rect(parts.frames, da, low, dw, 2.32, SILL + 0.015, door); pane(da + 0.2, low + 1.5, dw - 0.4, 0.55, 1, kk + 4); }
            if (i === 0) decor.door(parts.decor, party, at, da, low, dw, n);
            if (i === 0 && b.n) writeNumber(parts.numbers, b.n, da + dw / 2, low + 2.55, n, (p, q) => at(p, q, SILL + 0.04));
            const room = unit - dw - 1.4;
            const wa = flip ? a + 0.45 : da + dw + 0.5, ww = Math.min(2.6, room);
            if (room > 0.9 && pane(wa, 0.75, ww, 1.6, room > 1.8 ? 2 : 1, kk)) decor.windowDecor(parts.decor, party, at, wa, 0.75, ww, 1.6, n, true, kk);
          } else pane(a + unit * 0.2, 0.12, Math.min(3, unit * 0.6), 2.2, 3, kk);
          continue;
        }
        // Upper floors: one wide and one narrow window per house, in the same rhythm along the row.
        const wide = Math.min(1.7, unit * 0.36), slim = Math.min(0.85, unit * 0.18);
        if (pane(a + unit * 0.1, y + 0.85, wide, 1.45, 2, kk) && side === "front" && rand(kk + 50) < 0.6) decor.windowDecor(parts.decor, party, at, a + unit * 0.1, y + 0.85, wide, 1.45, n, false, kk);
        if (unit > 3.2) pane(a + unit * 0.64, y + 0.85, slim, 1.45, 1, kk + 3);
      }
    }

    /** Pointed windows between the buttresses, and a big door in the front. */
    function church() {
      const tall = high - low, n1 = Math.max(1, Math.floor(width / (tall > 22 ? 4.6 : 5.4))), pw = width / n1, stone = new THREE.Color("#c9bfa8"), lead = new THREE.Color("#4a4640");
      const lancet = (a: number, y: number, w: number, h: number, k: number) => {
        const tip = [a + w / 2, y + h] as Pt; if (![[a - 0.2, y], [a + w + 0.2, y], [a + w + 0.2, y + h - w * 0.8], [a - 0.2, y + h - w * 0.8], tip].every((c) => insideRing(c as Pt, flatRing))) return;
        const arch = (g: number, out: number, m: Mesher, c: THREE.Color) => { const p: THREE.Vector3[] = [at(a - g, y - g, out), at(a + w + g, y - g, out)]; for (let i = 0; i <= 6; i++) { const t = i / 6; p.push(at(a + w + g - (w / 2 + g) * t ** 1.5, y + h - w * 0.9 + (w * 0.9 + g) * Math.sin((t * Math.PI) / 2), out)); } for (let i = 5; i >= 0; i--) { const t = i / 6; p.push(at(a - g + (w / 2 + g) * t ** 1.5, y + h - w * 0.9 + (w * 0.9 + g) * Math.sin((t * Math.PI) / 2), out)); } for (let i = 1; i + 1 < p.length; i++) m.tri(p[0], p[i], p[i + 1], n, () => [0, 0], c); };
        arch(0.22, SILL, parts.frames, stone); arch(0, SILL + 0.03, night && rand(k) < 0.7 ? parts.lit : parts.glass, night ? new THREE.Color("#e0a35a") : PANES[k % 3 | 0] ?? PANES[0]);
        for (let i = 1; i < 3; i++) rect(parts.frames, a + (w * i) / 3 - 0.04, y, 0.08, h - w * 0.75, SILL + 0.05, lead);
        for (let q = y + 1; q < y + h - w; q += 1.1) rect(parts.frames, a, q, w, 0.05, SILL + 0.05, lead);
      };
      if (width < 2.6) return;
      for (let i = 0; i < n1; i++) {
        const a = from + (i + 0.5) * pw, w = Math.min(2.4, pw * 0.42), kk = s + i * 13;
        if (low < 1 && side === "front" && i === n1 >> 1) { const h = Math.min(4.2, tall * 0.4); rect(parts.frames, a - 1.35, low, 2.7, h + 0.3, SILL, stone); rect(parts.frames, a - 1.1, low, 2.2, h, SILL + 0.02, new THREE.Color("#4a3022")); rect(parts.frames, a - 0.03, low, 0.06, h, SILL + 0.03, lead); if (tall > h + 6) lancet(a - w / 2, low + h + 1.2, w, Math.min(9, tall - h - 3), kk); continue; }
        // A tower has a window on every level, a nave one that takes most of the wall.
        const levels = tall > 26 ? Math.floor(tall / 13) : 1;
        for (let l = 0; l < levels; l++) lancet(a - w / 2, low + (tall / levels) * l + Math.min(2.6, tall * 0.18), w, Math.min(11, (tall / levels) * 0.62), kk + l);
      }
    }

    /** Old town houses: a door with a light above it, and rows of tall windows with glazing bars, lower on every floor. */
    function sashes() {
      const storey = 3.35, floors = Math.max(1, Math.round((high - low) / storey)), n1 = Math.max(1, Math.round(width / 2.05)), pw = width / n1, white = new THREE.Color("#efece2"), doorAt = rand(s + 5) > 0.5 ? n1 - 1 : 0, shut = rand(s + 8) < 0.16, green = new THREE.Color(["#2f4a38", "#3a2a26", "#27385a", "#5a2320"][Math.floor(rand(s + 9) * 4)]);
      if (side === "side" && width < 2.5) return;
      for (let f = low < 1 ? 0 : Math.ceil(low / storey); f <= floors; f++) {
        const y = f * storey, h = f === 0 ? 2.05 : Math.max(1.05, 1.95 - f * 0.22), w = Math.min(1.12, pw - 0.5);
        if (w < 0.55 || y + 1.2 > high) break;
        for (let i = 0; i < n1; i++) {
          const a = from + i * pw + (pw - w) / 2, kk = s + f * 101 + i * 31;
          if (taken(a, y, w) || (side === "side" && rand(kk) < 0.55)) continue;
          if (f === 0 && low < 0.8 && side === "front" && i === doorAt) {
            rect(parts.frames, a - 0.1, low, w + 0.2, 3.02, SILL, white);
            rect(parts.frames, a, low, w, 2.2, SILL + 0.015, green);
            rect(night && rand(kk) < 0.6 ? parts.lit : parts.glass, a + 0.04, low + 2.3, w - 0.08, 0.6, SILL + 0.03, night ? GLOW[1] : PANES[0]);
            decor.door(parts.decor, party, at, a, low, w, n);
            if (b.n) writeNumber(parts.numbers, b.n, a + w + 0.32, low + 1.75, n, (p, q) => at(p, q, SILL + 0.04));
            continue;
          }
          if (!pane(a, y + 0.75, w, h, 2, kk)) continue;
          // Glazing bars, a stone sill and sometimes shutters.
          for (const q of [0.34, 0.67]) rect(parts.frames, a, y + 0.75 + h * q, w, 0.045, SILL + 0.06, white);
          rect(parts.frames, a - 0.08, y + 0.75 + h * 0.5 - 0.03, w + 0.16, 0.07, SILL + 0.062, white);
          rect(parts.frames, a - 0.14, y + 0.6, w + 0.28, 0.12, SILL + 0.05, new THREE.Color("#b9b2a2"));
          if (shut && f < 2 && pw - w > 0.9) for (const x of [a - 0.52, a + w + 0.08]) rect(parts.frames, x, y + 0.72, 0.44, h + 0.06, SILL + 0.02, green);
          if (side === "front" && rand(kk + 50) < 0.4) decor.windowDecor(parts.decor, party, at, a, y + 0.75, w, h, n, f === 0, kk);
        }
      }
    }

    /** Offices, halls, schools and the like: bands of glass, roller doors, tall windows. */
    function works() {
      const floors = Math.max(1, Math.floor((high + 0.35) / (use === 2 || use === 7 ? 3.3 : 3.8))), step = use === 2 || use === 7 ? 3.3 : 3.8, ground = low < 0.8;
      if (use === 3 || use === 1 || use === 5) {
        // A hall: a strip of glass under the roof, and doors big enough for a lorry.
        const n1 = Math.max(1, Math.floor(width / 3.2)), pw = width / n1, top = high - 1.5;
        if (top > 3) for (let i = 0; i < n1; i++) pane(from + i * pw + 0.25, top, pw - 0.5, 0.75, Math.max(1, Math.round(pw / 1.6)), s + i * 13);
        if (ground && use === 3 && side !== "back" && width > 7) for (let i = 0; i < Math.floor(width / 9); i++) {
          const a = from + (i + 0.5) * (width / Math.floor(width / 9)) - 1.7, h = Math.min(3.6, high - 1.9);
          if (h < 2.2 || taken(a, 0, 3.4)) continue;
          rect(parts.frames, a - 0.1, low, 3.6, h + 0.1, SILL, new THREE.Color("#5b6268"));
          for (let j = 0; j < 7; j++) rect(parts.frames, a, low + (j * h) / 7 + 0.02, 3.4, h / 7 - 0.04, SILL + 0.02, new THREE.Color(j % 2 ? "#a9b0b5" : "#b6bcc0"));
        }
        if (ground && side === "front" && !shops.length) entrance(from + width * 0.5);
        return;
      }
      for (let f = low < 1 ? 0 : Math.ceil(low / step); f < floors; f++) {
        const y = f * step;
        if (use === 2 || use === 7) {
          // One long band per floor.
          const n1 = Math.max(1, Math.round(width / 1.5)), pw = width / n1;
          for (let i = 0; i < n1; i++) if (!taken(from + i * pw, y, pw) && !(f === 0 && side === "front" && !shops.length && Math.abs(i + 0.5 - n1 / 2) < 1.2)) pane(from + i * pw + 0.12, y + 0.95, pw - 0.24, 1.55, 1, s + f * 101 + i * 13);
        } else {
          const n1 = Math.max(1, Math.round(width / 3.4)), pw = width / n1;
          for (let i = 0; i < n1; i++) if (!taken(from + i * pw, y, pw) && !(f === 0 && side === "front" && !shops.length && i === n1 >> 1)) pane(from + i * pw + 0.4, y + 0.8, pw - 0.8, 2, 3, s + f * 101 + i * 13);
        }
      }
      if (ground && side === "front" && !shops.length) entrance(from + width * 0.5);
    }
    function entrance(mid: number) {
      if (width < 3 || high - low < 2.8) return;
      rect(parts.frames, mid - 1.1, low, 2.2, 2.45, SILL + 0.01, frame);
      for (const a of [mid - 1.03, mid + 0.03]) rect(night ? parts.lit : parts.glass, a, low + 0.05, 1, 2.3, SILL + 0.03, night ? new THREE.Color("#dfe8f2") : PANES[0]);
      if (b.n) writeNumber(parts.numbers, b.n, mid, low + 2.62, n, (p, q) => at(p, q, SILL + 0.04));
    }
  }
}
