import * as THREE from "three";
import { insideRing, type Pt } from "../shared/places.ts";
import { Mesher, cutLevel, newell, triangulate } from "./mesher.ts";
import * as decor from "./decor.ts";
import { writeNumber } from "./lettering.ts";
import { rand } from "./textures.ts";
import { Openings, type Opening } from "./openings.ts";
import type { Building, Layout, World } from "./world.ts";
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
  openings = new Openings();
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

/** One building, wall by wall. */
export function* house(b: Building, world: World, parts: HouseParts, night: boolean, plain: Mesher | null, block: (a: THREE.Vector3, b: THREE.Vector3) => void) {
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
  // Frames and door in the colours of this very house.
  if (b.x) { frame = new THREE.Color(b.x[0]); door = new THREE.Color(b.x[1]); }
  // Slight differences between neighbours, as in real brickwork.
  const tint = 0.96 + rand(seed + 9) * 0.08;
  wall = wall.clone().multiplyScalar(tint);
  base = base.clone().multiplyScalar(tint);

  // Only homes are dressed up; an office or a hall has no tree in the window.
  // Before the war houses were narrower and higher, with tall sash windows.
  const under = wall.clone().multiplyScalar(0.62);
  const aged = b.y > 1000 && b.y < 1925 && top > 4;
  const use = b.t ?? 0, party = use ? { ...decor.plan(b), level: 0 } : decor.plan(b);
  let shops: Front[] = [], doors: number[] = [];
  const front = b.w[b.d]?.[0].map((i) => v[i]), facing = front ? newell(front) : null;
  for (const [k, face] of b.w.entries()) {
    if (k) yield; // a tower has hundreds of walls
    const rings = face.map((r) => r.map((i) => v[i])), n = newell(rings[0]), len = Math.hypot(n.x, n.z) || 1;
    const ux = n.z / len, uz = -n.x / len, along = (p: THREE.Vector3) => p.x * ux + p.z * uz;
    const low = Math.min(...rings[0].map((p) => p.y)), high = Math.max(...rings[0].map((p) => p.y));
    if (low < 1.5) {
      // Whatever is no higher than a step does not stop anybody.
      const ends = high > 0.8 ? rings[0].filter((p) => p.y < 1.5) : [];
      for (let i = 0; i + 1 < ends.length; i++) block(ends[i], ends[i + 1]);
    }
    const uv = (p: THREE.Vector3): [number, number] => [along(p) / 2, p.y / 2];
    if (plain) { triangulate(rings, n, (p, q, r) => plain.tri(p, q, r, n, (w) => [w.x + w.z, w.y / 1.6])); continue; }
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
      shops = places.map(([, x, y, w, kind, name, bare]): Front => ({ bare: Boolean(bare), from: (x / 100) * ux - (y / 100) * uz - w / 200, width: w / 100, kind: kind as Kind, name }));
      shops.forEach((f, i) => storefront(parts, at, n, Math.max(0, low), high, f, seed + k * 31 + i * 7, night));
    } else shops = [];
    doors = (b.h ?? []).filter((h) => h[0] === k).map(([, x, y]) => (x / 100) * ux - (y / 100) * uz);
    if (b.e[k] && top > 3.6 && Math.abs(n.y) < 0.2) openings(rings[0], n, along, ux, uz, low, high, k === b.d ? "front" : (facing && Math.abs(facing.dot(n)) > 0.7) || (top > 15 && use === 0) ? "back" : "side", seed + k * 17);
  }
  if (!plain && top > 3) yield* trims();
  const flat = shade(3, "#77777a"), tile = shade(2, rand(seed + 1) > 0.25 ? "#3f3f43" : "#8a4a38");
  for (const face of b.r) {
    const rings = face.map((r) => r.map((i) => v[i])), n = newell(rings[0]);
    // Tiles run along the slope; a flat roof is felt or gravel and has none.
    const side = new THREE.Vector3(n.z, 0, -n.x).normalize(), steep = Math.max(0.2, Math.hypot(n.x, n.z));
    if (n.y > 0.97) triangulate(rings, n, (p, q, r) => parts.walls.plaster.tri(p, q, r, n, (w) => [w.x / 2, w.z / 2], flat));
    else triangulate(rings, n, (p, q, r) => parts.roofs.tri(p, q, r, n, (w) => [w.dot(side) / 2, w.y / steep / 2], tile));
  }

  if (front && facing && b.g > 0) {
    const l = Math.hypot(facing.x, facing.z) || 1;
    doors = (b.h ?? []).filter((h) => h[0] === b.d).map(([, x, y]) => (x / 100) * (facing.z / l) + (y / 100) * (facing.x / l));
    const known = b.l !== undefined ? world.layouts?.[b.l] : undefined, way = known?.parts.find((p) => p[0] === "door");
    if (known && way) { const u = front.map((p) => p.x * (facing.z / l) - p.z * (facing.x / l)), a = Math.min(...u); doors = [a + (way[1] + way[3] / 2) * ((Math.max(...u) - a) / known.width)]; }
    garden(front, facing);
  }
  if (front && facing) decor.eaves(parts.decor, party, front, facing);

  /** Along the top of every wall runs a gutter or a strip of zinc, and rain pipes come down between the houses. */
  function* trims(): Generator<void> {
    const zinc = new THREE.Color("#8b9093"), light = new THREE.Color("#dedbd3"), pale = rand(seed + 31) < 0.55;
    for (const [k, face] of b.w.entries()) {
      if (!b.e[k]) continue;
      yield;
      const ring = face[0].map((i) => v[i]), n = newell(ring), high = Math.max(...ring.map((p) => p.y)), low = Math.min(...ring.map((p) => p.y));
      if (Math.abs(n.y) > 0.2 || high - low < 2.4) continue;
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length], len = Math.hypot(q.x - p.x, q.z - p.z);
        if (len < 0.8 || Math.abs(p.y - q.y) > 0.12 || Math.min(p.y, q.y) < low + (high - low) * 0.45) return;
        const sloped = high - Math.max(p.y, q.y) > 0.5 || b.r.some((f) => { const m = newell(f[0].map((j) => v[j])); return m.y < 0.95 && m.y > 0.2 && f[0].some((j) => v[j].distanceTo(p) < 0.15); });
        const out = sloped ? 0.13 : 0.05, h = sloped ? 0.13 : 0.2, c = sloped ? (pale ? light : zinc) : aged ? light : zinc, y = Math.max(p.y, q.y);
        const at = (w: THREE.Vector3, o: number, yy: number) => new THREE.Vector3(w.x + n.x * o, yy, w.z + n.z * o), up = new THREE.Vector3(0, 1, 0);
        parts.frames.quad([at(p, out, y - h), at(q, out, y - h), at(q, out, y + 0.02), at(p, out, y + 0.02)], n, c);
        parts.frames.quad([at(p, 0, y + 0.02), at(q, 0, y + 0.02), at(q, out, y + 0.02), at(p, out, y + 0.02)], up, c);
        parts.frames.quad([at(p, 0, y - h), at(q, 0, y - h), at(q, out, y - h), at(p, out, y - h)], up.clone().negate(), under);
        // The pipe is at one end of the house, and only where the wall reaches the ground.
        if (low < 0.8 && len > 3 && (sloped || rand(seed + k) < 0.5)) {
          const t = 0.16 / len, w = rand(seed + 41) > 0.5 ? p.clone().lerp(q, t) : q.clone().lerp(p, t), ux = (q.x - p.x) / len, uz = (q.z - p.z) / len, r = 0.045;
          const edge = (s: number, o: number, yy: number) => new THREE.Vector3(w.x + ux * s + n.x * o, yy, w.z + uz * s + n.z * o), tone = sloped && pale ? light : zinc;
          parts.frames.quad([edge(-r, 0.1, low), edge(r, 0.1, low), edge(r, 0.1, y - h), edge(-r, 0.1, y - h)], n, tone);
          for (const s of [-r, r]) parts.frames.quad([edge(s, 0.01, low), edge(s, 0.1, low), edge(s, 0.1, y - h), edge(s, 0.01, y - h)], new THREE.Vector3(ux * Math.sign(s), 0, uz * Math.sign(s)), tone.clone().multiplyScalar(0.7));
        }
      });
    }
  }

  /** Where the door is, measured along a front from its left end. */
  function doorAt(unit: number, s: number, from = 0, one = true) {
    // Where it is known the door stands there. A long front only has the doors that are known, a house of its own always one.
    const real = doors.find((x) => x >= from && x < from + unit);
    if (real !== undefined) return Math.max(0.15, Math.min(unit - 1.15, real - from - 0.5));
    return doors.length && !one ? NaN : rand(s + 5) > 0.5 ? unit - 1.45 : 0.45;
  }

  function garden(ring: THREE.Vector3[], n: THREE.Vector3) {
    const len = Math.hypot(n.x, n.z) || 1, ux = n.z / len, uz = -n.x / len, along = (p: THREE.Vector3) => p.x * ux + p.z * uz;
    const o = ring[0], oa = along(o), from = Math.min(...ring.map(along)), width = Math.max(...ring.map(along)) - from, depth = b.g / 100, up = new THREE.Vector3(0, 1, 0);
    if (width < 3) return;
    const at = (a: number, out: number, y: number) => new THREE.Vector3(o.x + (a - oa) * ux + n.x * out, y, o.z + (a - oa) * uz + n.z * out);
    const flat = (m: Mesher, a: number, w: number, out0: number, out1: number, y: number) => m.quad([at(a, out0, y), at(a + w, out0, y), at(a + w, out1, y), at(a, out1, y)], up, undefined, (p) => [p.x, p.z]);
    const units = Math.max(1, Math.round(width / 5.4)), unit = width / units, s = seed + b.d * 17;
    decor.yard(parts.decor, party, (p, y, out) => at(p, out, y), from, unit, depth, (doorAt(unit, s, from) || 0.45) + 0.5, new THREE.Vector3(ux, 0, uz));
    for (let i = 0; i < units; i++) {
      const a = from + i * unit, way = doorAt(unit, s, a, units === 1), door = a + (Number.isNaN(way) ? 0.45 : way), k = s + i * 53, green = rand(k + 1);
      // Every front yard has a low edge along the pavement. Some are laid with slabs, with a bed along the house and pots on them.
      const laid = green <= 0.3 || (aged && depth < 3), edge = new THREE.Color("#8f8a82");
      flat(laid ? parts.path : parts.lawn, a, unit, 0.02, depth, 0.03);
      if (!laid) flat(parts.path, door - 0.15, 1.3, 0.02, depth, 0.045);
      for (const [p, q] of [[a, door - 0.2], [door + 1.2, a + unit]]) if (q - p > 0.3) {
        const h = 0.13, w0 = depth - 0.1;
        parts.frames.quad([at(p, depth, 0), at(q, depth, 0), at(q, depth, h), at(p, depth, h)], n, edge); parts.frames.quad([at(p, w0, h), at(q, w0, h), at(q, depth, h), at(p, depth, h)], up, edge); parts.frames.quad([at(p, w0, 0), at(q, w0, 0), at(q, w0, h), at(p, w0, h)], n.clone().negate(), edge);
      }
      if (laid && depth > 0.9 && (!aged || green < 0.45)) for (const [p, q] of [[a + 0.15, door - 0.35], [door + 1.35, a + unit - 0.15]]) if (q - p > 0.5) {
        flat(parts.lawn, p, q - p, 0.02, Math.min(0.5, depth * 0.4), 0.05);
        for (let x = p + 0.3; x < q - 0.1; x += 0.55 + rand(k + Math.round(x * 9)) * 0.5) { const g = at(x, Math.min(0.3, depth * 0.25), 0); parts.bushes.push([g.x, -g.z, 0.3 + rand(k + Math.round(x * 7)) * 0.6, 0.24 + rand(k + Math.round(x * 5)) * 0.1]); }
        // A pot or two in the sun.
        for (let j = 0; j < 1 + Math.floor(rand(k + 60) * 2); j++) { const x = p + 0.3 + rand(k + j * 11 + 61) * Math.max(0.1, q - p - 0.6), o = depth * (0.62 + rand(k + j + 62) * 0.15), c = new THREE.Color(["#7a4a36", "#4a4d50", "#b9b2a5"][Math.floor(rand(k + j + 63) * 3)]), r = 0.17, t = 0.34;
          for (const [e, f, g, i2] of [[-r, r, r, r], [r, r, r, -r], [r, -r, -r, -r], [-r, -r, -r, r]]) { const u = at(x + e, o + f, 0), v2 = at(x + g, o + i2, 0); parts.frames.quad([u, v2, v2.clone().setY(t), u.clone().setY(t)], new THREE.Vector3(u.x + v2.x, 0, u.z + v2.z).multiplyScalar(0.5).sub(at(x, o, 0)).normalize(), c); }
          const g = at(x, o, 0); parts.bushes.push([g.x, -g.z, t + 0.35 + rand(k + j + 64) * 0.35, 0.24]); }
      }
      const spans = [[a + 0.1, door - 0.25], [door + 1.25, a + unit - 0.1]].filter(([p, q]) => q - p > 0.6);
      if (rand(k + 2) > 0.4 && depth > 1.4) for (const [p, q] of spans) {
        const h = 0.55 + rand(k + 3) * 0.45, d0 = depth - 0.45, d1 = depth - 0.05;
        const c = (w: number, out: number, y: number) => at(w, out, y), wall = (x: THREE.Vector3, y: THREE.Vector3, m: THREE.Vector3) => parts.hedge.quad([x, y, y.clone().setY(h), x.clone().setY(h)], m, undefined, (v) => [along(v) / 1.2 + v.dot(n) / 1.2, v.y / 1.2]);
        const side = new THREE.Vector3(ux, 0, uz);
        wall(c(p, d1, 0), c(q, d1, 0), n); wall(c(p, d0, 0), c(q, d0, 0), n.clone().negate());
        wall(c(p, d0, 0), c(p, d1, 0), side.clone().negate()); wall(c(q, d0, 0), c(q, d1, 0), side);
        parts.hedge.quad([c(p, d0, h), c(q, d0, h), c(q, d1, h), c(p, d1, h)], up, undefined, (v) => [v.x / 1.2, v.z / 1.2]);
      }
      if (!laid) for (const [p, q] of spans) for (let j = 0; j < Math.min(4, (q - p) * depth / 3); j++) {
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
    const hole = (a: number, y: number, w: number, h: number, o: Opening, f: THREE.Color, c: THREE.Color, z = 0.006) =>
      parts.openings.add([at(a, y, z), at(a + w, y, z), at(a + w, y + h, z), at(a, y + h, z)], n, w, h, o, f, c, low < 1 && y < STOREY - 0.3 ? base : wall);
    const pane = (a: number, y: number, w: number, h: number, split: number, key: number, rows = 1) => {
      // Every corner has to lie on the wall, also below a sloping roof.
      if (![[a - 0.15, y - 0.1], [a + w + 0.15, y - 0.1], [a + w + 0.15, y + h + 0.2], [a - 0.15, y + h + 0.2]].every((c) => insideRing(c as Pt, flatRing))) return false;
      const on = night && rand(key * 7 + 1) < 0.42, luck = rand(key * 3 + 8), cloth = w > 0.6 && h > 1 && !on ? (luck < 0.2 ? 1 : luck < 0.32 ? 2 : 0) : 0;
      hole(a, y, w, h, { across: split, rows, lit: on, cloth, seed: key }, rows > 1 ? new THREE.Color("#efece2") : frame, on ? GLOW[Math.floor(rand(key + 2) * GLOW.length)] : PANES[Math.floor(rand(key + 6) * PANES.length)]);
      // The sill sticks out of the wall, with a shadow below it, or at night with some of the light from inside on it.
      const c = GLOW[0];
      for (const [y0, tall, out, tone] of [[y - 0.08, 0.08, 0.055, LEDGE]] as [number, number, number, THREE.Color][]) {
        rect(parts.frames, a - 0.07, y0, w + 0.14, tall, out, tone);
        parts.frames.quad([at(a - 0.07, y0 + tall, 0), at(a + w + 0.07, y0 + tall, 0), at(a + w + 0.07, y0 + tall, out), at(a - 0.07, y0 + tall, out)], new THREE.Vector3(0, 1, 0), tone);
      }
      if (on) rect(parts.lit, a - 0.06, y - 0.34, w + 0.12, 0.26, 0.008, wall.clone().multiply(c).multiplyScalar(0.42));
      else rect(parts.frames, a - 0.06, y - 0.17, w + 0.12, 0.09, 0.008, under);
      // Bricks on their end carry the wall above the window.
      if (material === "brick" && split < 3) parts.walls.brick.quad([at(a - 0.1, y + h, 0.008), at(a + w + 0.1, y + h, 0.008), at(a + w + 0.1, y + h + 0.21, 0.008), at(a - 0.1, y + h + 0.21, 0.008)], n, wall.clone().multiplyScalar(0.8), (p) => [p.y / 2, along(p) / 2]);
      return true;
    };
    const doorway = (a: number, y: number, w: number, h: number, f: THREE.Color, c: THREE.Color, key: number, z = 0.006) => hole(a, y, w, h, { door: true, lit: night && rand(key * 5 + 3) < 0.55, seed: Math.floor(rand(key) * 97) }, f, c, z);
    /** Metal bars in front of a tall window. */
    const railing = (a: number, y: number, w: number, h: number, out: number) => {
      const dark = new THREE.Color("#2b2f33");
      rect(parts.frames, a, y + h - 0.05, w, 0.05, out, dark); rect(parts.frames, a, y, w, 0.06, out, dark);
      for (let x = 0; x <= w - 0.02; x += 0.11) rect(parts.frames, a + x, y, 0.025, h, out, dark);
      for (const x of [a, a + w]) for (let o = 0.02; o < out; o += 0.11) parts.frames.quad([at(x, y, o), at(x, y, o + 0.03), at(x, y + h, o + 0.03), at(x, y + h, o)], new THREE.Vector3(ux * (x > a ? 1 : -1), 0, uz * (x > a ? 1 : -1)), dark);
      parts.frames.quad([at(a, y, 0), at(a + w, y, 0), at(a + w, y, out), at(a, y, out)], new THREE.Vector3(0, 1, 0), dark);
    };
    /** A thin roof that sticks out of the wall. */
    const slabOut = (a: number, y: number, w: number, h: number, out: number, c: THREE.Color) => {
      rect(parts.frames, a, y, w, h, out, c);
      parts.frames.quad([at(a, y + h, 0), at(a + w, y + h, 0), at(a + w, y + h, out), at(a, y + h, out)], new THREE.Vector3(0, 1, 0), c);
      parts.frames.quad([at(a, y, 0), at(a + w, y, 0), at(a + w, y, out), at(a, y, out)], new THREE.Vector3(0, -1, 0), c.clone().multiplyScalar(0.6));
      for (const [e, d] of [[a, -1], [a + w, 1]]) parts.frames.quad([at(e, y, 0), at(e, y + h, 0), at(e, y + h, out), at(e, y, out)], new THREE.Vector3(ux * d, 0, uz * d), c.clone().multiplyScalar(0.8));
    };
    /** The front as it was measured in a photo. */
    function arranged(l: Layout) {
      const FRONT = 0.018, k = width / l.width, glow = (i: number) => night && rand(s + i * 7) < 0.45, pick = (i: number) => (glow(i) ? GLOW[i % GLOW.length] : PANES[i % PANES.length]);
      l.parts.forEach(([kind, x0, y, w0, h0, more], i) => {
        const a = from + Math.max(0.02, x0 * k), w = Math.min(w0 * k, from + width - 0.02 - a), h = Math.min(h0, high - 0.06 - y);
        if (w < 0.08 || h < 0.1) return;
        if (kind === "panel") parts.walls.plaster.quad([at(a, y, 0.01), at(a + w, y, 0.01), at(a + w, y + h, 0.01), at(a, y + h, 0.01)], n, new THREE.Color(String(more)), (p) => [along(p) / 2, p.y / 2]);
        else if (kind === "slit") hole(a, y, w, h, { across: 1, lit: false, seed: i }, frame, PANES[0], FRONT);
        else if (kind === "shutter") { rect(parts.frames, a, y, w, h, 0.05, new THREE.Color("#4d545b")); for (let q = 0; q < h; q += 0.09) rect(parts.frames, a, y + q, w, 0.012, 0.055, new THREE.Color("#343a40")); }
        else if (kind === "balcony") railing(a, y, w, h, y < 2 ? 0.9 : 0.3);
        else if (kind === "garage") {
          // Leaves of steel, a little back in the wall.
          const tone = new THREE.Color(["#75797c", "#8a8c8b", "#5c4a42", "#4c5357"][Math.floor(rand(seed + 77) * 4)]);
          rect(parts.frames, a, y, w, h, 0.008, new THREE.Color("#1d1f21"));
          for (let q = 0.04; q < h - 0.12; q += 0.42) rect(parts.frames, a + 0.06, y + q, w - 0.12, Math.min(0.4, h - 0.1 - q), 0.014, tone);
        }
        else if (kind === "canopy") slabOut(a, y, w, h, 0.95, new THREE.Color("#8d8f90"));
        else if (kind === "porch") {
          // A box of timber in front of the brick, as deep as a hall.
          const c = new THREE.Color(String(more)), out = 0.55, uv = (p: THREE.Vector3): [number, number] => [(along(p) + p.dot(n)) / 2, p.y / 2];
          parts.walls.boards.quad([at(a, y, out), at(a + w, y, out), at(a + w, y + h, out), at(a, y + h, out)], n, c, uv);
          for (const [e, d] of [[a, -1], [a + w, 1]]) parts.walls.boards.quad([at(e, y, 0), at(e, y, out), at(e, y + h, out), at(e, y + h, 0)], new THREE.Vector3(ux * d, 0, uz * d), c.clone().multiplyScalar(0.85), uv);
          slabOut(a - 0.06, y + h, w + 0.12, 0.1, out + 0.08, new THREE.Color("#5b5e60"));
        }
        else if (kind === "door") {
          doorway(a, y, w, 2.2, frame, door, s, FRONT); hole(a, y + 2.24, w, h - 2.24, { across: 1, lit: glow(i), seed: i }, frame, pick(i), FRONT);
          decor.door(parts.decor, party, at, a, low, w, n);
          if (b.n) {
            // Next to the door, on the side where there is wall; else above it.
            const half = b.n.length * 0.075 + 0.05, free = (m: number) => m - half > from && m + half < from + width && l.parts.every(([kind2, x2, y2, w2, h2]) => kind2 === "panel" || kind2 === "canopy" || y2 > 1.9 || y2 + h2 < 1.6 || m + half < from + x2 * k || m - half > from + (x2 + w2) * k);
            const spot = [a + w + half + 0.08, a - half - 0.08].find(free);
            writeNumber(parts.numbers, b.n, spot ?? a + w / 2, spot === undefined ? Math.min(y + h + 0.06, high - 0.4) : 1.62, n, (p, q) => at(p, q, 0.03));
          }
        } else {
          // In a porch the window is in the front of that, not in the wall behind it.
          const box = l.parts.find((p) => p[0] === "porch" && x0 >= p[1] - 0.05 && x0 + w0 <= p[1] + p[3] + 0.05 && y < p[4]);
          hole(a, y, w, h, { across: Number(more ?? 1), rows: 1, lit: glow(i), cloth: glow(i) ? 0 : [0, 1, 2, 0][Math.floor(rand(s + i) * 4)], seed: s + i }, frame, pick(i), box ? 0.556 : FRONT);
          if (box) return;
          if (kind === "box") for (const [x, q, ww, hh] of [[a - 0.12, y - 0.12, w + 0.24, 0.12], [a - 0.12, y + h, w + 0.24, 0.12], [a - 0.12, y, 0.12, h], [a + w, y, 0.12, h]]) {
            // A frame that sticks out of the wall like a box.
            rect(parts.frames, x, q, ww, hh, 0.22, frame);
            parts.frames.quad([at(x, q + hh, 0), at(x + ww, q + hh, 0), at(x + ww, q + hh, 0.22), at(x, q + hh, 0.22)], new THREE.Vector3(0, 1, 0), frame);
            parts.frames.quad([at(x, q, 0), at(x + ww, q, 0), at(x + ww, q, 0.22), at(x, q, 0.22)], new THREE.Vector3(0, -1, 0), frame.clone().multiplyScalar(0.7));
            for (const [e, d] of [[x, -1], [x + ww, 1]]) parts.frames.quad([at(e, q, 0), at(e, q + hh, 0), at(e, q + hh, 0.22), at(e, q, 0.22)], new THREE.Vector3(ux * d, 0, uz * d), frame.clone().multiplyScalar(0.85));
          } else if (kind === "window") { rect(parts.frames, a - 0.05, y - 0.08, w + 0.1, 0.08, 0.055, LEDGE); if (y < 2 && w > 1) decor.windowDecor(parts.decor, party, at, a, y, w, h, n, true, s + i); }
        }
      });
    }
    // Behind a shop front there are no living room windows.
    const taken = (a: number, y: number, w: number) => y < FRONT_HEIGHT && shops.some((f) => a + w > f.from - 0.2 && a < f.from + f.width + 0.2);
    const known = b.l !== undefined && side === "front" ? world.layouts?.[b.l] : undefined;
    if (known && !shops.length) return arranged(known);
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
            const dw = 1, way = doorAt(unit, s, a, units === 1), da = a + way, flip = way > unit / 2 - 0.5;
            if (Number.isNaN(way)) { const w = Math.min(2.6, unit - 1.2); if (w > 0.9 && pane(a + (unit - w) / 2, 0.75, w, 1.6, w > 1.8 ? 2 : 1, kk)) decor.windowDecor(parts.decor, party, at, a + (unit - w) / 2, 0.75, w, 1.6, n, true, kk); continue; }
            if (unit > 3 || i === 0 || doors.length) doorway(da - 0.05, low, dw + 0.1, 2.36, frame, door, kk + 4);
            if (i === 0) decor.door(parts.decor, party, at, da, low, dw, n);
            if (i === 0 && b.n) writeNumber(parts.numbers, b.n, flip ? da - 0.32 : da + dw + 0.32, low + 1.62, n, (p, q) => at(p, q, 0.025));
            const room = (flip ? way : unit - way - dw) - 0.95;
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
      const storey = 3.35, floors = Math.max(1, Math.round((high - low) / storey)), n1 = Math.max(1, Math.round(width / 2.05)), pw = width / n1, white = new THREE.Color("#efece2"), known = doors.map((x) => Math.max(0, Math.min(n1 - 1, Math.floor((x - from) / pw)))), entries = known.length ? known : [rand(s + 5) > 0.5 ? n1 - 1 : 0], shut = rand(s + 8) < 0.16, green = new THREE.Color(["#2f4a38", "#3a2a26", "#27385a", "#5a2320"][Math.floor(rand(s + 9) * 4)]);
      if (side === "side" && width < 2.5) return;
      for (let f = low < 1 ? 0 : Math.ceil(low / storey); f <= floors; f++) {
        const y = f * storey, h = f === 0 ? 2.05 : Math.max(1.05, 1.95 - f * 0.22), w = Math.min(1.12, pw - 0.5);
        if (w < 0.55 || y + 1.2 > high) break;
        for (let i = 0; i < n1; i++) {
          const a = from + i * pw + (pw - w) / 2, kk = s + f * 101 + i * 31;
          if (taken(a, y, w) || (side === "side" && rand(kk) < 0.55)) continue;
          if (f === 0 && low < 0.8 && side === "front" && entries.includes(i)) {
            rect(parts.frames, a - 0.1, low, 0.1, 3.02, 0.03, white); rect(parts.frames, a + w, low, 0.1, 3.02, 0.03, white); rect(parts.frames, a - 0.14, low + 2.96, w + 0.28, 0.16, 0.06, white); rect(parts.frames, a, low + 2.2, w, 0.09, 0.03, white);
            doorway(a, low, w, 2.2, white, green, kk);
            hole(a, low + 2.29, w, 0.67, { across: 1, lit: night && rand(kk) < 0.6, seed: kk }, white, night && rand(kk) < 0.6 ? GLOW[1] : PANES[0]);
            decor.door(parts.decor, party, at, a, low, w, n);
            if (b.n) writeNumber(parts.numbers, b.n, a + w + 0.32, low + 1.75, n, (p, q) => at(p, q, SILL + 0.04));
            continue;
          }
          if (!pane(a, y + 0.75, w, h, 2, kk, 3)) continue;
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
        if (ground && side === "front" && !shops.length) for (const x of doors.length ? doors : [from + width * 0.5]) entrance(Math.max(from + 1.4, Math.min(from + width - 1.4, x)));
        return;
      }
      for (let f = low < 1 ? 0 : Math.ceil(low / step); f < floors; f++) {
        const y = f * step;
        if (use === 2 || use === 7) {
          // One long band per floor.
          const n1 = Math.max(1, Math.round(width / 1.5)), pw = width / n1;
          for (let i = 0; i < n1; i++) if (!taken(from + i * pw, y, pw) && !(f === 0 && side === "front" && !shops.length && (doors.length ? doors.some((x) => Math.abs(from + (i + 0.5) * pw - x) < 1.1 + pw / 2) : Math.abs(i + 0.5 - n1 / 2) < 1.2))) pane(from + i * pw + 0.12, y + 0.95, pw - 0.24, 1.55, 1, s + f * 101 + i * 13);
        } else {
          const n1 = Math.max(1, Math.round(width / 3.4)), pw = width / n1;
          for (let i = 0; i < n1; i++) if (!taken(from + i * pw, y, pw) && !(f === 0 && side === "front" && !shops.length && (doors.length ? doors.some((x) => Math.abs(from + (i + 0.5) * pw - x) < 1.1 + pw / 2) : i === n1 >> 1))) pane(from + i * pw + 0.4, y + 0.8, pw - 0.8, 2, 3, s + f * 101 + i * 13);
        }
      }
      if (ground && side === "front" && !shops.length) for (const x of doors.length ? doors : [from + width * 0.5]) entrance(Math.max(from + 1.4, Math.min(from + width - 1.4, x)));
    }
    function entrance(mid: number) {
      if (width < 3 || high - low < 2.8) return;
      hole(mid - 1.1, low, 2.2, 2.45, { across: 2, lit: night, seed: s }, frame, night ? new THREE.Color("#dfe8f2") : PANES[0]);
      if (b.n) writeNumber(parts.numbers, b.n, mid, low + 2.62, n, (p, q) => at(p, q, SILL + 0.04));
    }
  }
}
