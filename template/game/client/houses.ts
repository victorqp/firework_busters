import * as THREE from "three";
import { insideRing, type Pt } from "../shared/places.ts";
import { Mesher, cutLevel, newell, triangulate } from "./mesher.ts";
import * as decor from "./decor.ts";
import { footing } from "./footing.ts";
import { writeNumber } from "./lettering.ts";
import { rand } from "./textures.ts";
import { behind, drawFace } from "./faces.ts";
import { gable, type Gable } from "./gables.ts";
import { under as covered, type Stand, type Vaults } from "./vaults.ts";
import { Openings, type Opening } from "./openings.ts";
import { points, type Building, type Layout, type World } from "./world.ts";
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

/** How far a point is from a piece of line. */
function toLine([x, y]: Pt, [ax, ay]: Pt, [bx, by]: Pt): number {
  const l = (bx - ax) ** 2 + (by - ay) ** 2, t = l ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0;
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
}

/** Colour and material near the ground of a house whose looks are known, for the wall around its yard; null when they are not. */
export function groundFloor(b: Building, world: World): { color: THREE.Color; material: Material } | null {
  const style = world.styles[b.s], own = world.palette[b.c[1]] ?? world.palette[b.c[0]];
  if (style) return { color: new THREE.Color(style.base ?? style.wall), material: (style.base ? style.baseMaterial : null) ?? style.material };
  return own ? { color: new THREE.Color(own), material: "brick" } : null;
}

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
  // Plastered or of sandstone, says the register.
  if (b.a?.[1] && !world.styles[b.s]) { wall = new THREE.Color(b.a[1] === "stone" ? "#b9ab8f" : b.a[1] === "plaster" ? ["#d8d2c4", "#e4e0d6", "#cfc6b2"][Math.floor(rand(seed + 5) * 3)] : "#4d5a4a"); material = b.a[1] === "wood" ? "boards" : "plaster"; }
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
  /** The walls of the hollows below the first floor, and the one at the back of it that has the front door when nothing else is known. */
  let entered = false;
  const inner = new Set<number>();
  for (const [flat, cm] of b.i ?? []) {
    const ring = points(flat);
    b.w.forEach((face, k) => { if (face[0].length === 4 && face[0].every((i) => { const x = (b.o[0] + b.v[i * 3]) / 100, y = (b.o[1] + b.v[i * 3 + 1]) / 100, z = b.v[i * 3 + 2]; return (z === 0 || z === cm) && ring.some(([ax, ay], j) => toLine([x, y], [ax, ay], ring[(j + 1) % ring.length]) < 0.06); })) inner.add(k); });
  }
  const niche = ((): number => {
    if (!facing || b.t) return -1;
    const l = Math.hypot(facing.x, facing.z) || 1;
    let best = -1, wide = 0.95;
    // At the back of it, or else in its side.
    const cut = b.w[b.d][0].some((i) => b.i?.some(([, cm]) => b.v[i * 3 + 2] === cm));
    for (const ahead of cut ? [0.9, -0.4] : [0.9]) if (best < 0) for (const k of inner) if (b.e[k]) {
      const ring = b.w[k][0].map((i) => v[i]), m = newell(ring), ml = Math.hypot(m.x, m.z) || 1, w = Math.max(...ring.map((p) => Math.hypot(p.x - ring[0].x, p.z - ring[0].z)));
      if (m.dot(facing) / l / ml > ahead && w > wide) { best = k; wide = w; }
    }
    return best;
  })();
  const porch = b.l === undefined ? niche : -1;
  /** From where to where the house reaches along its front, over all walls that face the street, some of which stand back. */
  const whole = ((): [number, number, number, THREE.Vector3] | null => {
    if (!front || !facing || b.l === undefined) return null;
    const l = Math.hypot(facing.x, facing.z) || 1, ux = facing.z / l, uz = -facing.x / l, n = new THREE.Vector3(facing.x / l, 0, facing.z / l), deep = front[0].dot(n);
    // Some houses stand back a long way beside a part that sticks out. As wide as the photo showed it is right.
    const size = world.layouts?.[b.l]?.width ?? 0, reach = (far: number) => {
    let lo = Infinity, hi = -Infinity;
    b.w.forEach((face, k) => {
      if (!b.e[k]) return;
      const ring = face[0].map((i) => v[i]), m = newell(ring), back = deep - ring[0].dot(n);
      if (m.dot(n) < 0.95 || back < -2.5 || back > far) return;
      for (const p of ring) { const a = p.x * ux + p.z * uz; lo = Math.min(lo, a); hi = Math.max(hi, a); }
    });
    return [lo, hi]; }, near = reach(4), all = near[1] - near[0] < size * 0.75 ? reach(11) : near, [lo, hi] = Math.abs(all[1] - all[0] - size) < Math.abs(near[1] - near[0] - size) ? all : near;
    return hi > lo ? [lo, hi, deep, n] : null;
  })();
  /** What the photo of this front showed, with a door where it showed none, and on which wall each part of it is. */
  const seen = ((): { layout: Layout; on: number[] } | null => {
    const known = b.l !== undefined ? world.layouts?.[b.l] : undefined;
    if (!known || !whole) return null;
    const [lo, hi, deep, n] = whole, k = (hi - lo) / known.width, list = known.parts.map((p) => [...p] as Layout["parts"][number]), flatKinds = ["panel", "canopy", "balcony", "landing", "porch", "aside", "recess", "sidedoor"];
    const walls = b.w.map((face, i) => {
      const ring = face[0].map((j) => v[j]), m = newell(ring), a = ring.map((p) => p.x * n.z - p.z * n.x);
      return { i, ring: ring.map((p) => [p.x * n.z - p.z * n.x, p.y] as Pt), ok: b.e[i] === 1 && m.dot(n) > 0.95, from: Math.min(...a), to: Math.max(...a), low: Math.min(...ring.map((p) => p.y)), high: Math.max(...ring.map((p) => p.y)), back: deep - ring[0].dot(n) };
    }).filter((w) => w.ok && w.back > -4 && w.back < 11 && w.to - w.from > 0.5).sort((p, q) => p.back - q.back);
    // The surveys know where the entrance stands back. There the door is, also when the photo was read a little beside it.
    const deep_ = walls.find((w) => w.i === niche), way = list.find((p) => p[0] === "door");
    if (deep_ && (!way || deep_.to - deep_.from < 2.3) && !list.some((p) => p[0] === "recess")) {
      const mid = ((deep_.from + deep_.to) / 2 - lo) / k, w = Math.min(way?.[3] ?? 1, (deep_.to - deep_.from - 0.1) / k), off = way ? Math.abs(way[1] + way[3] / 2 - mid) * k : 0;
      if (!way) list.push(["door", mid - w / 2, 0, w, 2.3, 1]); else if (off < (deep_.to - deep_.from) / 2 + 1.2) { way[1] = mid - w / 2; way[3] = w; }
    }
    // Nothing at all of the ground floor was seen: then it gets what such a house usually has, see openings().
    const hidden = !known.parts.some(([kind, , y]) => y < 1.95 && kind !== "panel" && kind !== "canopy") && walls.some((w) => w.low < 0.8 && w.to - w.from > 3);
    if (!use && !hidden && !b.m && !list.some((p) => p[0] === "door" || p[0] === "sidedoor")) {
      // Every home has a door. Where the photo did not show it, it stands where the front has room for it.
      const busy = list.filter((p) => !flatKinds.includes(p[0]) && p[2] < 2.2).map((p) => [p[1] - 0.15, p[1] + p[3] + 0.15]), free = (x: number) => busy.every(([p, q]) => x + 1 < p || x > q);
      let best: number | null = null;
      for (const w of walls) if (best === null && w.low < 1 && w.to - w.from > 1.3) for (let x = (w.from - lo) / k + 0.2; x + 1.2 < (w.to - lo) / k; x += 0.1) if (free(x)) { best = x; break; }
      // No room: then one of the windows on the ground is the door.
      if (best === null) { const i = list.findIndex((p) => p[0] === "window" && p[2] < 1.95 && p[3] >= 0.9); if (i >= 0) { const [, x, , w] = list[i]; list.splice(i, 1, ["door", x, 0, 1, 2.3, 1], ...(w > 2 ? [["window", x + 1.1, 0.7, w - 1.1, 1.6, 1] as Layout["parts"][number]] : [])); } }
      else list.push(["door", best, 0, 1, 2.3, 1]);
    }
    // Nobody builds one window over another, or half behind a door: what was read a little too wide gives way.
    for (const d of list) if (d[0] === "door" && d[3] * k < 0.9) { const more = 0.92 / k - d[3]; d[1] = Math.max(0, d[1] - more / 2); d[3] += more; }
    const solid = list.filter((p) => !flatKinds.includes(p[0])).sort((p, q) => Number(q[0] === "door") - Number(p[0] === "door") || Number(q[0] === "garage") - Number(p[0] === "garage") || q[3] * q[4] - p[3] * p[4]);
    for (let i = 0; i < solid.length; i++) for (let j = 0; j < i; j++) {
      const p = solid[i], q = solid[j], top = q[0] === "door" ? Math.max(2.3, q[2] + q[4]) : q[2] + q[4];
      if (p[3] <= 0 || q[3] <= 0 || Math.min(p[1] + p[3], q[1] + q[3]) - Math.max(p[1], q[1]) < 0.02 || Math.min(p[2] + p[4], top) - Math.max(p[2], q[2]) < 0.05) continue;
      const left = q[1] - 0.1 - p[1], right = p[1] + p[3] - (q[1] + q[3] + 0.1), above = p[2] + p[4] - top - 0.1;
      if (Math.max(left, right) >= 0.3) { if (left >= right) p[3] = left; else { p[1] = q[1] + q[3] + 0.1; p[3] = right; } }
      else if (above >= 0.3) { p[2] = top + 0.1; p[4] = above; } else p[3] = 0;
    }
    for (let i = list.length - 1; i >= 0; i--) if (list[i][3] <= 0) list.splice(i, 1);
    const on = list.map(([kind, x, y, w, h]) => {
      const mid = lo + (x + w / 2) * k, up = y + h / 2, tall = walls.filter((q) => up > q.low && up < q.high && (!b.i || mid < q.from || mid > q.to || insideRing([mid, up], q.ring)) && (kind !== "door" || (q.low < 1 && q.to - q.from > 1)));
      const hit = tall.find((q) => mid >= q.from && mid < q.to && (kind !== "door" || q.to - q.from > 1)) ?? tall.filter((q) => q.to - q.from > Math.min(1, w * 0.8)).sort((p, q) => Math.max(p.from - mid, mid - p.to) - Math.max(q.from - mid, mid - q.to))[0];
      return hit?.i ?? -1;
    });
    return { layout: { width: known.width, parts: list }, on };
  })();
  /** Doors and windows so far, so that no other one comes over them, also where a house was surveyed with two walls in one place. */
  const placed: { nx: number; nz: number; out: number; a: number; y: number; w: number; h: number }[] = [];
  /** The measured shape of a front that gets the gable the register tells of. */
  const crown = ((): { kind: Gable; n: THREE.Vector3; from: number; width: number; shoulder: number; peak: number; pointed: boolean; group: number[] } | null => {
    if (!b.a || !front || !facing || b.m) return null;
    const l = Math.hypot(facing.x, facing.z) || 1, n = new THREE.Vector3(facing.x / l, 0, facing.z / l), along = (p: THREE.Vector3) => p.x * n.z - p.z * n.x, deep = front[0].dot(n);
    // The survey often cuts a front in two at the ridge, so all walls in this plane that touch count as one.
    const group = [b.d], spans = b.w.map((f) => { const r = f[0].map((i) => v[i]), a = r.map(along); return { r, lo: Math.min(...a), hi: Math.max(...a) }; });
    let from = spans[b.d].lo, to = spans[b.d].hi;
    for (let more = true; more;) {
      more = false;
      spans.forEach(({ r, lo, hi }, i) => { if (group.includes(i) || !b.e[i] || hi - lo < 0.5 || newell(r).dot(n) < 0.95 || Math.abs(deep - r[0].dot(n)) > 0.7 || lo > to + 0.3 || hi < from - 0.3) return; group.push(i); from = Math.min(from, lo); to = Math.max(to, hi); more = true; });
    }
    const all = group.flatMap((i) => spans[i].r), width = to - from, peak = Math.max(...all.map((p) => p.y));
    // The shoulders: how high the wall is at its two sides.
    const edge = (a: number) => Math.max(...all.filter((p) => Math.abs(along(p) - a) < 0.35).map((p) => p.y)), shoulder = Math.min(edge(from), edge(to));
    return width > 2.4 && width < 14 && shoulder > 3.5 ? { kind: b.a[0], n, from, width, shoulder, peak, pointed: peak - shoulder > 0.9, group } : null;
  })();
  const hall = world.landmarks.find((l): l is Vaults | Stand => (l.kind === "vaults" || l.kind === "stand") && l.building === b.id);
  /** A round front was surveyed as a row of narrow walls, each a little further round. */
  const bow = Boolean(front && facing && !b.t && b.l === undefined && !(b.y > 1000 && b.y < 1925) && Math.max(...front.map((p) => Math.hypot(p.x - front[0].x, p.z - front[0].z))) < 2.2);
  // The wall with the door first, then the front: what comes later gives way.
  const entry = porch >= 0 ? porch : seen ? seen.on[seen.layout.parts.findIndex((p) => p[0] === "door")] ?? -1 : -1, rank = (k: number) => (k === entry ? 0 : k === b.d ? 1 : 2);
  for (const [k, face] of [...b.w.entries()].sort((p, q) => rank(p[0]) - rank(q[0]) || p[0] - q[0])) {
    if (k) yield; // a tower has hundreds of walls
    const rings = face.map((r) => r.map((i) => v[i])), n = newell(rings[0]), len = Math.hypot(n.x, n.z) || 1;
    const ux = n.z / len, uz = -n.x / len, along = (p: THREE.Vector3) => p.x * ux + p.z * uz;
    const low = Math.min(...rings[0].map((p) => p.y)), high = Math.max(...rings[0].map((p) => p.y));
    if (low < 1.5) {
      // Whatever is no higher than a step does not stop anybody.
      // Nor does an opening with a way through it, see passages.ts.
      if (high > 0.8) for (const [p, q] of footing(face[0], (i) => v[i].y < 1.5, b.k, Boolean(b.i))) block(v[p], v[q]);
    }
    // Under a roof of vaults only the lower part is seen; the vaults are drawn by themselves.
    if (hall && rings[0].every((p) => covered(hall, p.x, -p.z)) && !plain) { const cut = hall.kind === "stand" ? hall.base : 4.5, c = low < cut ? cutLevel(rings[0], cut, true) : []; if (c.length > 2) triangulate([c], n, (p, q, r) => parts.walls.plaster.tri(p, q, r, n, (w) => [along(w) / 2, w.y / 2], wall)); continue; }
    const uv = (p: THREE.Vector3): [number, number] => [along(p) / 2, p.y / 2];
    if (plain) { triangulate(rings, n, (p, q, r) => plain.tri(p, q, r, n, (w) => [w.x + w.z, w.y / 1.6])); continue; }
    const emit = (part: THREE.Vector3[][], c: THREE.Color, m: Material) => triangulate(part, n, (p, q, r) => parts.walls[m].tri(p, q, r, n, uv, c));
    if (crown && crown.group.includes(k) && crown.pointed && crown.kind !== "point" && rings.length === 1) {
      // The gable itself is drawn in gables.ts; beside it one sees the roof, a little further back.
      const upper = cutLevel(rings[0], crown.shoulder, false), lower = cutLevel(rings[0], crown.shoulder, true);
      if (lower.length > 2) emit([lower], wall, material);
      if (upper.length > 2) triangulate([upper.map((p) => p.clone().addScaledVector(n, -0.25 / len))], n, (p, q, r) => parts.roofs.tri(p, q, r, n, uv, shade(2, "#4a4441")));
    } else if (rings.length === 1 && (base !== wall || baseMaterial !== material) && low < 1 && high > STOREY + 0.5) {
      emit([cutLevel(rings[0], STOREY - 0.1, true)], base, baseMaterial);
      const upper = cutLevel(rings[0], STOREY - 0.1, false);
      if (material === "shingle" && high > CLAD + 0.6) {
        // The cladding only covers the first floor; a dark attic storey sits on top of it.
        emit([cutLevel(upper, CLAD, true)], wall, material);
        emit([cutLevel(upper, CLAD, false)], ATTIC, "boards");
      } else emit([upper], wall, material);
    } else emit(rings, high <= STOREY + 0.5 ? base : wall, high <= STOREY + 0.5 ? baseMaterial : material);
    const ends = rings[0].filter((p) => p.y < low + 0.3), span = ends.length > 1 ? ends : rings[0];
    if (b.m && Math.abs(n.y) < 0.2) { let p = span[0], q = span[0]; for (const e of span) { if (along(e) < along(p)) p = e; if (along(e) > along(q)) q = e; } if (behind(b.m, [p.x, -p.z], [q.x, -q.z], [n.x / len, -n.z / len])) continue; }
    const cap = crown && crown.pointed && crown.kind !== "point" && crown.group.includes(k) ? crown.shoulder : Infinity;
    // Where walls were measured one by one, the shops are on those.
    const places = b.m?.length ? [] : (b.p ?? []).filter((p) => p[0] === k);
    if (places.length) {
      const o = rings[0][0], oa = along(o), at = (a: number, y: number, out: number) => new THREE.Vector3(o.x + (a - oa) * ux + n.x * out, y, o.z + (a - oa) * uz + n.z * out);
      shops = places.map(([, x, y, w, kind, name]): Front => ({ from: (x / 100) * ux - (y / 100) * uz - w / 200, width: w / 100, kind: kind as Kind, name }));
      shops.forEach((f, i) => storefront(parts, at, n, Math.max(0, low), high, f, seed + k * 31 + i * 7, night));
    } else shops = [];
    doors = (b.h ?? []).filter((h) => h[0] === k).map(([, x, y]) => (x / 100) * ux - (y / 100) * uz);
    if (b.e[k] && top > 3.6 && Math.abs(n.y) < 0.2) openings(cap < high ? cutLevel(rings[0], cap, true) : rings[0], n, along, ux, uz, low, Math.min(cap, high), k, k === b.d || k === porch || (whole && n.dot(whole[3]) > 0.95 && Math.abs(whole[2] - rings[0][0].dot(whole[3]) - 0.75) < 3.25) || seen?.on.includes(k) ? "front" : (facing && Math.abs(facing.dot(n)) > 0.7) || (top > 15 && use === 0) ? "back" : "side", seed + k * 17);
  }
  if (crown && !plain) {
    const { kind, n, from, width, shoulder, peak, pointed } = crown, o = front![0], oa = o.x * n.z - o.z * n.x;
    gable(kind, parts, (a, y, out) => new THREE.Vector3(o.x + (a - oa) * n.z + n.x * out, y, o.z - (a - oa) * n.x + n.z * out), n, from, width, pointed || kind === "cornice" || kind === "raised" ? shoulder : shoulder - 0.9, pointed ? peak : Math.max(top, shoulder + 1.6), wall, material, night, seed, (a, y, w, h) => {
      const out = o.x * n.x + o.z * n.z;
      for (let again = 0; again < 3; again++) for (const p of placed) if (p.nx * n.x + p.nz * n.z > 0.95 && Math.abs(p.out - out) < 0.3 && p.a < a + w + 0.05 && p.a + p.w > a - 0.05 && p.y < y + h && p.y + p.h > y - 0.05) y = p.y + p.h + 0.2;
      return y;
    });
  }
  if (b.m && !plain) for (const f of b.m) { drawFace(f, parts, night, 0, frame, wall); yield; }
  if (!plain && top > 3) yield* trims();
  const flat = shade(3, "#77777a"), tile = shade(2, rand(seed + 1) > 0.25 ? "#3f3f43" : "#8a4a38");
  for (const face of b.r) {
    const rings = face.map((r) => r.map((i) => v[i])), n = newell(rings[0]);
    if (hall && rings[0].every((p) => covered(hall, p.x, -p.z, 1.6))) continue;
    // Tiles run along the slope; a flat roof is felt or gravel and has none.
    const side = new THREE.Vector3(n.z, 0, -n.x).normalize(), steep = Math.max(0.2, Math.hypot(n.x, n.z));
    if (n.y > 0.97) triangulate(rings, n, (p, q, r) => parts.walls.plaster.tri(p, q, r, n, (w) => [w.x / 2, w.z / 2], flat));
    else triangulate(rings, n, (p, q, r) => parts.roofs.tri(p, q, r, n, (w) => [w.dot(side) / 2, w.y / steep / 2], tile));
  }

  // Nobody climbs in through the window: where the front had no room for a door, it is in the next wall one comes to.
  if (!entered && !plain && b.q >= 0 && !use && !b.m?.length && !b.p?.length && top > 3.6 && facing) {
    const fl = Math.hypot(facing.x, facing.z) || 1;
    const walls = [...b.w.entries()].flatMap(([k, face]) => {
      const ring = face[0].map((i) => v[i]), m = newell(ring), l = Math.hypot(m.x, m.z) || 1, lo = Math.min(...ring.map((p) => p.y)), hi = Math.max(...ring.map((p) => p.y)), w = Math.max(...ring.map((p) => Math.hypot(p.x - ring[0].x, p.z - ring[0].z)));
      // A photo showed that it is not in the front.
      if (b.l !== undefined && world.layouts?.[b.l]?.parts.some((p) => p[0] === "sidedoor") && m.dot(facing) / l / fl > 0.9) return [];
      return b.e[k] && Math.abs(m.y) < 0.2 && lo < 0.5 && hi - lo > 2.4 && w > 1.4 ? [{ k, ring, m, l, lo, hi, far: 1 - m.dot(facing) / l / fl - Math.min(w, 5) * 0.02 }] : [];
    }).sort((p, q) => p.far - q.far);
    for (const { k, ring, m, l, lo, hi } of walls) { if (entered) break; const ux = m.z / l, uz = -m.x / l; openings(ring, m, (p) => p.x * ux + p.z * uz, ux, uz, lo, hi, k, "door", seed + k); }
  }

  // Ceiling, floor and posts of the hollows.
  for (const [flat, cm, posts, columns = []] of b.i ?? []) {
    const ring = points(flat), high = cm / 100, up = new THREE.Vector3(0, 1, 0), level = (y: number) => [ring.map(([x, z]) => new THREE.Vector3(x, y, -z))];
    if (plain) continue;
    triangulate(level(high), up, (p, q, r) => parts.walls.plaster.tri(p, r, q, up.clone().negate(), (w) => [w.x / 2, w.z / 2], new THREE.Color("#8c8780")));
    triangulate(level(0.035), up, (p, q, r) => parts.path.tri(p, q, r, up, (w) => [w.x, w.z]));
    const all = [...posts, ...columns];
    for (let i = 0; i < all.length; i += 2) {
      const x = all[i] / 100, z = -all[i + 1] / 100, r = i < posts.length ? 0.06 : 0.17, c = style ? frame.clone().multiplyScalar(0.8) : new THREE.Color("#6d6a66");
      for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) parts.frames.quad([0, 1, 2, 3].map((j) => new THREE.Vector3(x + nx * r + (j === 1 || j === 2 ? 1 : -1) * nz * r, j > 1 ? high : 0, z + nz * r - (j === 1 || j === 2 ? 1 : -1) * nx * r)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3], new THREE.Vector3(nx, 0, nz), c);
    }
  }

  if (front && facing && b.g > 0) {
    const l = Math.hypot(facing.x, facing.z) || 1;
    doors = (b.h ?? []).filter((h) => h[0] === b.d).map(([, x, y]) => (x / 100) * (facing.z / l) + (y / 100) * (facing.x / l));
    const known = seen?.layout, way = known?.parts.find((p) => p[0] === "door");
    if (known && way) { const [lo, hi] = whole!; doors = [lo + (way[1] + way[3] / 2) * ((hi - lo) / known.width)]; }
    garden(front, facing);
  }
  if (front && facing) decor.eaves(parts.decor, party, front, facing);

  /** Along the top of every wall runs a gutter or a strip of zinc, and rain pipes come down between the houses. */
  function* trims(): Generator<void> {
    const zinc = new THREE.Color("#8b9093"), light = new THREE.Color("#dedbd3"), pale = rand(seed + 31) < 0.55;
    for (const [k, face] of b.w.entries()) {
      if (!b.e[k] || inner.has(k)) continue;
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
    // Only what was seen from the air is there: no hedge, bush or lawn is made up.
    const [share, plants, soil] = b.j ?? [0, [], []], green = share > 75, edge = new THREE.Color("#8f8a82");
    flat(green ? parts.lawn : parts.path, from, width, 0.02, depth, 0.03);
    for (let i = 0; i < soil.length; i += 3) { const p = from + Math.max(0, soil[i] / 10), q = from + Math.min(width, soil[i + 1] / 10), d = soil[i + 2] / 10; if (q > p) flat(parts.lawn, p, q - p, Math.max(0.02, d - 0.25), Math.min(depth, d + 0.25), 0.04); }
    const ways: [number, number][] = [];
    for (let i = 0; i < units; i++) {
      const a = from + i * unit, way = doorAt(unit, s, a, units === 1);
      if (!Number.isNaN(way)) ways.push([a + way - 0.2, a + way + 1.2]);
    }
    if (green) for (const [p, q] of ways) flat(parts.path, p, q - p, 0.02, depth, 0.045);
    // Between the ways to the doors: a strip of concrete along the pavement, or the wall that stands there.
    const spans: [number, number][] = [];
    let begin = from;
    for (const [p, q] of ways) { if (p - begin > 0.3) spans.push([begin, p]); begin = Math.max(begin, q); }
    if (from + width - begin > 0.3) spans.push([begin, from + width]);
    const slab = (m: Mesher, p: number, q: number, d0: number, d1: number, h: number, c: THREE.Color) => {
      const side = new THREE.Vector3(ux, 0, uz), uv = (w: THREE.Vector3): [number, number] => [(along(w) + w.dot(n)) / 2, w.y / 2];
      m.quad([at(p, d1, 0), at(q, d1, 0), at(q, d1, h), at(p, d1, h)], n, c, uv); m.quad([at(p, d0, 0), at(q, d0, 0), at(q, d0, h), at(p, d0, h)], n.clone().negate(), c, uv);
      m.quad([at(p, d0, 0), at(p, d1, 0), at(p, d1, h), at(p, d0, h)], side.clone().negate(), c, uv); m.quad([at(q, d0, 0), at(q, d1, 0), at(q, d1, h), at(q, d0, h)], side, c, uv);
      m.quad([at(p, d0, h), at(q, d0, h), at(q, d1, h), at(p, d1, h)], up, c, (w) => [w.x / 2, w.z / 2]);
    };
    for (const [p, q] of spans) if (b.u) {
      const h = b.u / 100;
      slab(parts.walls.brick, p, q, depth - 0.2, depth, h, base);
      for (const e of [p, q - 0.2]) if (e > from + 0.05 && e < from + width - 0.25) slab(parts.walls.brick, e, e + 0.2, 0.02, depth - 0.2, h, base);
    } else slab(parts.frames, p, q, depth - 0.1, depth, 0.1, edge);
    // Plants in a row of two metres or more are a hedge, the others bushes.
    const rows = new Map<number, [number, number][]>(), free = (x: number) => !ways.some(([p, q]) => x > p && x < q);
    for (let i = 0; i < plants.length; i += 3) { const x = from + plants[i] / 10; if (free(x) && x < from + width) rows.set(plants[i + 1], [...(rows.get(plants[i + 1]) ?? []), [x, plants[i + 2] / 10]]); }
    for (const [d, list] of rows) for (let i = 0; i < list.length;) {
      let k = i; while (k + 1 < list.length && list[k + 1][0] - list[k][0] < 0.6 && Math.abs(list[k + 1][1] - list[k][1]) < 0.35) k++;
      const out = d / 10;
      if (k - i >= 3) { const h = list.slice(i, k + 1).reduce((t, v) => t + v[1], 0) / (k - i + 1); slab(parts.hedge, list[i][0] - 0.25, list[k][0] + 0.25, Math.max(0.05, out - 0.27), Math.min(depth, out + 0.27), h, new THREE.Color("#ffffff")); }
      else for (let q = i; q <= k; q++) { const g = at(list[q][0], Math.min(out, depth - 0.15), 0); parts.bushes.push([g.x, -g.z, list[q][1], 0.3 + rand(s + q * 7 + d) * 0.08]); }
      i = k + 1;
    }
  }

  function openings(ring: THREE.Vector3[], n: THREE.Vector3, along: (p: THREE.Vector3) => number, ux: number, uz: number, low: number, high: number, nr: number, side: "front" | "back" | "side" | "door", s: number) {
    const flatRing = ring.map((p) => [along(p), p.y] as Pt), from = Math.min(...flatRing.map((p) => p[0])), width = Math.max(...flatRing.map((p) => p[0])) - from;
    const ahead = Boolean(facing && facing.dot(n) > 0.94 * Math.hypot(facing.x, facing.z));
    const round = bow && side !== "back" && facing && facing.dot(n) > 0.3 * Math.hypot(facing.x, facing.z) && width > 0.8 && width < 2.3 && high - low > 2;
    const mine = side === "front" && Boolean(seen?.on.includes(nr));
    if (!round && !mine && side !== "door" && (width < (ahead && aged ? 1.1 : 1.6) || high - low < 2.2)) return;
    // A fin, or the side of a stack of balconies; but the front of a tall old house is often made of narrow parts.
    if (!mine && side !== "door" && top > 15 && width < 3.7 && !aged && !(facing && Math.abs(facing.dot(n)) > 0.94 * Math.hypot(facing.x, facing.z))) return;
    const o = ring[0], oa = along(o);
    const at = (a: number, y: number, out: number) => new THREE.Vector3(o.x + (a - oa) * ux + n.x * out, y, o.z + (a - oa) * uz + n.z * out);
    // Where a way goes through the building there is nothing to put a window or a door in.
    const gaps = (b.k ?? []).map(([p, q]) => [v[p], v[q]]).filter((e) => e.every((p) => Math.abs((p.x - o.x) * n.x + (p.z - o.z) * n.z) < 0.1) && e.every((p) => along(p) > from - 0.1 && along(p) < from + width + 0.1)).map(([p, q]) => [Math.min(along(p), along(q)), Math.max(along(p), along(q))]);
    // Nor below a storey that sticks out.
    if (b.i && low < 0.5 && !inner.has(nr)) {
      const cuts = flatRing.flatMap(([a, y], i) => { const [c, z] = flatRing[(i + 1) % flatRing.length]; return (y > 1) !== (z > 1) ? [a + ((1 - y) / (z - y)) * (c - a)] : []; }).sort((p, q) => p - q);
      let at = from;
      for (let i = 0; i + 1 < cuts.length; i += 2) { if (cuts[i] - at > 0.3) gaps.push([at, cuts[i]]); at = cuts[i + 1]; }
      if (from + width - at > 0.3) gaps.push([at, from + width]);
    }
    const ux0 = -uz, uz0 = ux, open = (a: number, y: number, w: number) => y < 2.5 && gaps.some(([p, q]) => a + w > p - 0.05 && a < q + 0.05);
    const rect = (m: Mesher, a: number, y: number, w: number, h: number, out: number, c: THREE.Color) => open(a, y, w) ? undefined : m.quad([at(a, y, out), at(a + w, y, out), at(a + w, y + h, out), at(a, y + h, out)], n, c);
    const hole = (a: number, y: number, w: number, h: number, o: Opening, f: THREE.Color, c: THREE.Color, z = 0.006) => open(a, y, w) ? undefined :
      parts.openings.add([at(a, y, z), at(a + w, y, z), at(a + w, y + h, z), at(a, y + h, z)], n, w, h, o, f, c, low < 1 && y < STOREY - 0.3 ? base : wall);
    /** What is left of a place for a door or a window beside those that are there already; null when that is too little. */
    const room = (a: number, y: number, w: number, h: number, door = false): [number, number] | null => {
      const nx = n.x / (Math.hypot(n.x, n.z) || 1), nz = n.z / (Math.hypot(n.x, n.z) || 1), out = o.x * nx + o.z * nz;
      for (const p of placed) {
        if (p.nx * nx + p.nz * nz < 0.95 || Math.abs(p.out - out) > 0.3 || Math.min(y + h, p.y + p.h) - Math.max(y, p.y) < 0.06 || Math.min(a + w, p.a + p.w) - Math.max(a, p.a) < 0.01) continue;
        const left = p.a - 0.08 - a, right = a + w - (p.a + p.w + 0.08);
        if (Math.max(left, right) < (door ? 0.8 : 0.32)) return null;
        if (left >= right) w = left; else { a = p.a + p.w + 0.08; w = right; }
      }
      placed.push({ nx, nz, out, a, y, w, h });
      return [a, w];
    };
    const pane = (a: number, y: number, w: number, h: number, split: number, key: number, rows = 1) => {
      // Every corner has to lie on the wall, also below a sloping roof.
      const lies = (x: number, q: number, t: number) => [[x - 0.15, y - 0.1], [x + q + 0.15, y - 0.1], [x + q + 0.15, y + t + 0.2], [x - 0.15, y + t + 0.2]].every((c) => insideRing(c as Pt, flatRing));
      if (!lies(a, w, h)) {
        // There it is smaller, or moves to where the wall is higher.
        if (y < 2.5 || side === "side" || crown) return false;
        let found = false;
        for (const [q, t] of [[w, h], [w, h * 0.75], [w * 0.7, h * 0.7], [Math.min(w, 0.7), Math.min(h, 0.8)]]) { for (const d of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6]) if (!found && t >= 0.7 && lies(a + (w - q) / 2 + d, q, t)) { a += (w - q) / 2 + d; w = q; h = t; found = true; } if (found) break; }
        if (!found) return false;
      }
      const fits = room(a, y, w, h); if (!fits) return false; [a, w] = fits;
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
    const doorway = (a: number, y: number, w: number, h: number, f: THREE.Color, c: THREE.Color, key: number, z = 0.006) => (z < 0.01 && !room(a, y, w, h, true)) || open(a, y, w) ? undefined : (entered = true, hole(a, y, w, h, { door: true, lit: night && rand(key * 5 + 3) < 0.55, seed: Math.floor(rand(key) * 97) }, f, c, z));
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
    function arranged(l: Layout, fit = false): number {
      let drawn = 0;
      // Measured over the whole house; this wall gets what lies on it. Its neighbour may stand back or stick out.
      // Two walls never stand exactly parallel, and far from the middle of the map a hair's breadth of a turn is metres. So measure from this wall itself.
      const axis = whole?.[3], here = axis ? Math.min(...ring.map((p) => p.x * axis.z - p.z * axis.x)) : from, [lo, hi] = whole ? [whole[0] - here + from, whole[1] - here + from] : [from, from + width], FRONT = 0.018, k = (hi - lo) / l.width, glow = (i: number) => night && rand(s + i * 7) < 0.45, pick = (i: number) => (glow(i) ? GLOW[i % GLOW.length] : PANES[i % PANES.length]);
      // Doors first: a window gives way to a door.
      const first = (k: string) => (k === "door" ? 0 : k === "garage" ? 1 : 2);
      l.parts.map((p, i) => [p, i] as const).sort(([p, i], [q, j]) => first(p[0]) - first(q[0]) || i - j).forEach(([[kind, x0, y, w0, h0, more], i]) => {
        if (kind === "aside" || kind === "recess" || kind === "sidedoor") return;
        const left = lo + x0 * k, right = left + w0 * k, mid = (left + right) / 2, wide = kind === "panel" && !(b.i && y < 2 && seen && !fit);
        // A panel of colour may run over several walls; a window or a door is in the wall where its middle is.
        if (wide ? right < from || left > from + width : seen && !fit ? seen.on[i] !== nr : mid < from || mid >= from + width || y + h0 / 2 < low || y + h0 / 2 > high) return;
        // It moves along a little where the wall ends, and is only made smaller where the wall is narrower than it is.
        const full = Math.min(right - left, width - 0.04); let a = wide ? Math.max(from + 0.02, left) : Math.max(from + 0.02, Math.min(from + width - 0.02 - full, left)), w = wide ? Math.min(right, from + width - 0.02) - a : full, h = Math.min(h0, high - 0.06 - y);
        if (w < 0.08 || h < 0.1) return;
        // What was not measured has to stay clear of a sloping roof.
        if (fit && ![[a - 0.15, y + h + 0.25], [a + w + 0.15, y + h + 0.25]].every((c) => insideRing(c as Pt, flatRing))) return;
        // A window ends where the wall does.
        if (b.i && y < 2.3) for (const [p, q] of gaps) if (a < q + 0.05 && a + w > p - 0.05) { const l = p - 0.1 - a, r = a + w - q - 0.1; if (Math.max(l, r) < (kind === "door" ? 0.85 : 0.3)) return; if (l >= r) w = l; else { a = q + 0.1; w = r; } }
        if (["window", "frenchwindow", "box", "slit", "door", "garage", "shutter"].includes(kind)) { const fits = room(a, y, w, kind === "door" ? Math.max(2.25, h) : h, kind === "door"); if (!fits) return; [a, w] = fits; }
        drawn++;
        if (kind === "panel") parts.walls.plaster.quad([at(a, y, 0.01), at(a + w, y, 0.01), at(a + w, y + h, 0.01), at(a, y + h, 0.01)], n, new THREE.Color(String(more)), (p) => [along(p) / 2, p.y / 2]);
        else if (kind === "slit") hole(a, y, w, h, { across: 1, lit: false, seed: i }, frame, PANES[0], FRONT);
        else if (kind === "shutter") { rect(parts.frames, a, y, w, h, 0.05, new THREE.Color("#4d545b")); for (let q = 0; q < h; q += 0.09) rect(parts.frames, a, y + q, w, 0.012, 0.055, new THREE.Color("#343a40")); }
        else if (kind === "balcony") railing(a, y, w, h, Number(more) > 1 ? Number(more) / 100 : y < 2 ? 0.9 : 0.3);
        else if (kind === "garage") {
          // Leaves of steel, a little back in the wall.
          const tone = new THREE.Color(["#75797c", "#8a8c8b", "#5c4a42", "#4c5357"][Math.floor(rand(seed + 77) * 4)]);
          rect(parts.frames, a, y, w, h, 0.008, new THREE.Color("#1d1f21"));
          for (let q = 0.04; q < h - 0.12; q += 0.42) rect(parts.frames, a + 0.06, y + q, w - 0.12, Math.min(0.4, h - 0.1 - q), 0.014, tone);
        }
        else if (kind === "canopy") slabOut(a, y, w, h, 0.95, new THREE.Color("#8d8f90"));
        // A terrace in front of a door that lies higher than the street.
        else if (kind === "landing") slabOut(a, y, w, h, 1.3, new THREE.Color("#8b8680"));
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
            const half = b.n.length * 0.075 + 0.05, free = (m: number) => m - half > from && m + half < from + width && l.parts.every(([kind2, x2, y2, w2, h2]) => kind2 === "panel" || kind2 === "canopy" || y2 > 1.9 || y2 + h2 < 1.6 || m + half < lo + x2 * k || m - half > lo + (x2 + w2) * k);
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
      return drawn;
    }
    if (side === "door") {
      const taken = (a: number) => open(a - 0.1, low, 1.2) || placed.some((p) => p.nx * ux0 + p.nz * uz0 > 0.95 && Math.abs(p.out - (o.x * ux0 + o.z * uz0)) < 0.3 && p.y < 2.3 && p.a < a + 1.1 && p.a + p.w > a - 0.1);
      for (let a = from + 0.15; a + 1.1 < from + width; a += 0.2) if (!taken(a)) {
        doorway(a, low, 1, Math.min(2.3, high - 0.1), frame, door, s + 4); decor.door(parts.decor, party, at, a, low, 1, n);
        if (b.n) writeNumber(parts.numbers, b.n, a + 0.5, Math.min(high - 0.15, 2.5), n, (p, q) => at(p, q, 0.03));
        return;
      }
      return;
    }
    // The door is at the back of the hollow.
    if (nr === porch) {
      const w = Math.min(1, width - 0.1), a = from + (width - w) / 2;
      doorway(a, low, w, Math.min(2.3, high - 0.1), frame, door, s + 4);
      decor.door(parts.decor, party, at, a, low, w, n);
      if (b.n) writeNumber(parts.numbers, b.n, width > w + 1 ? a + w + 0.32 : a + w / 2, width > w + 1 ? 1.62 : Math.min(high - 0.2, 2.42), n, (p, q) => at(p, q, 0.03));
      return;
    }
    if (inner.has(nr) && side !== "front") {
      // Photos show windows in the side of the part that stays in front.
      const part = seen?.layout.parts.find((p) => p[0] === "aside"), across = facing && Math.abs(facing.dot(n)) < 0.4 * Math.hypot(facing.x, facing.z) * Math.hypot(n.x, n.z);
      if (part && across && width > 1.4) hole(from + 0.12, part[2], width - 0.24, Math.min(part[4], high - 0.1 - part[2]), { across: Number(part[5] ?? 3), lit: false, seed: s }, frame, PANES[0], 0.018);
      return;
    }
    if (round) return facet(ring[0] === front?.[0] && ring[1] === front?.[1]);
    // Behind a shop front there are no living room windows.
    const taken = (a: number, y: number, w: number) => y < FRONT_HEIGHT && shops.some((f) => a + w > f.from - 0.2 && a < f.from + f.width + 0.2);
    const known = side === "front" ? seen?.layout : undefined;
    // A photo seldom shows all of a long building; walls it does not reach get the windows such a building usually has.
    // Behind a hedge the photo did not show the ground floor: there it gets the door and window that such a house has.
    const unseen = known && !shops.length && low < 0.8 && width > 3 && !use && !known.parts.some(([kind, , y]) => y < 1.95 && kind !== "panel" && kind !== "canopy");
    // Nor does a house have no windows upstairs: trees or the edge of the photo were in the way.
    const blank = known && !shops.length && !use && high > 5.6 && width > 2 && !known.parts.some(([kind, , y, , h]) => y + h > 3.5 && kind !== "panel" && kind !== "canopy");
    if (known && !shops.length && (arranged(known) || known.width < 30) && !unseen && !blank) return;
    // Only the front has the door and its number, not the walls of the garden side or the garage.
    if (front && side === "front" && b.l === undefined && villa()) return;
    if (use === 9) return church();
    if (use && use !== 8 && !(aged && use !== 3)) return works();
    if (aged) return sashes();
    const first = low < 1 ? 0 : Math.ceil((low - 0.4) / STOREY), floors = Math.floor((high + 0.8) / STOREY);
    for (let f = known && !unseen && blank ? Math.max(1, first) : first; f < (unseen && !blank ? 1 : Math.max(first + 1, floors)); f++) {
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
            const dw = 1; let way = porch >= 0 ? NaN : doorAt(unit, s, a, units === 1);
            // Not where the ground floor stands back.
            if (open(a + way, low, dw)) { way = NaN; for (let x = 0.2; x < unit - 1.2; x += 0.2) if (!open(a + x, low, dw)) { way = x; break; } }
            const da = a + way, flip = way > unit / 2 - 0.5;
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

    /**
     * A detached house of after 2000 that no photo shows. Its shape, colours and garden are measured; only the places of the windows are
     * a guess: much glass below, few windows of very different sizes above, and a garage where the front garden is paved.
     */
    function villa(): boolean {
      const [lo, hi] = whole ? [whole[0], whole[1]] : [0, width], W = hi - lo, H = whole ? top : high;
      if (use || shops.length || b.y < 2000 || W < 6.4 || W > 15 || b.n.includes("-") || !b.n || b.e.some((open) => !open) || H < 4.6) return false;
      const q = rand(seed + 41), flip = rand(seed + 42) < 0.5, parts: Layout["parts"] = [], put = (kind: Layout["parts"][number][0], x: number, y: number, w: number, h: number, more: number) => { parts.push([kind, flip ? W - x - w : x, y, w, h, more]); };
      const garage = W > 9 && (b.j ? b.j[0] < 50 : rand(seed + 43) < 0.4), left = garage ? 3.6 : 0.6, glass = Math.min(4.4, W - left - 2.6), dx = left + glass + 0.45;
      if (garage) put("garage", 0.5, 0, 2.6, 2.35, 1);
      if (q < 0.7) put("window", left, 0.1, glass, 2.4, glass > 3 ? 3 : 2); else { put("window", left, 0.1, glass * 0.55, 2.4, 2); put("window", left + glass * 0.72, 1.1, glass * 0.28, 1.4, 1); }
      if (porch < 0) put("door", dx, 0, 1, 2.45, 1);
      if (W - dx > 2.1) put("window", dx + 1.08, 0.1, 0.4, 2.35, 1);
      for (let f = 1; 3.1 * f + 2.3 < H; f++) {
        const y = 3.1 * f, kind = f === 1 ? Math.floor(q * 4) : 4;
        if (kind === 0) { put("window", 0.7, y + 0.6, Math.min(4.6, W * 0.5), 1.2, 4); put("window", dx + 0.1, y + 0.1, 0.75, 2, 1); }
        else if (kind === 1) for (const t of [0.14, 0.42, 0.72]) put("window", W * t, y + 0.15, 1.05, 2, 1);
        else if (kind === 2) { put("box", W * 0.12, y + 0.45, 2, 1.55, 2); put("window", W * 0.62, y + 0.45, 1.5, 1.55, 1); }
        else if (kind === 3) { put("window", 0.7, y + 0.1, 2.5, 2.05, 2); put("window", W * 0.72, y + 0.9, 0.6, 1.2, 1); }
        else put("window", W * (q < 0.5 ? 0.18 : 0.4), y + 0.5, 1.8, 1.4, 2);
      }
      arranged({ width: W, parts }, true);
      return true;
    }

    /** One wall of a round front: a window on every floor, and the door in the middle one. */
    function facet(middle: boolean) {
      const w = width - 0.34;
      for (let f = low < 1 ? 0 : Math.ceil((low - 0.4) / STOREY); (f + 1) * STOREY < high + 0.5; f++) {
        if (f || !middle || low > 0.8) { pane(from + 0.17, f * STOREY + 0.85, w, 1.45, 1, s + f * 101); continue; }
        const dw = Math.min(1, width - 0.2), da = from + (width - dw) / 2;
        doorway(da, low, dw, 2.36, frame, door, s + 4);
        decor.door(parts.decor, party, at, da, low, dw, n);
        if (b.n) writeNumber(parts.numbers, b.n, from + width / 2, low + 2.52, n, (p, q) => at(p, q, 0.03));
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
      // The foot of a listed front is often of grey stone.
      if (side === "front" && b.a && low < 0.8 && rand(seed + 61) < 0.6 && !shops.length) rect(parts.frames, from, low, width, 0.62, 0.02, new THREE.Color(rand(seed + 62) < 0.6 ? "#8f8f8a" : "#a8a294"));
      const lift = low > 0.4 && low < 1.1 ? low : 0; // above a cellar that sticks out
      for (let f = low < 1.1 ? 0 : Math.ceil(low / storey); f <= floors; f++) {
        const y = f * storey + lift, h = f === 0 ? 2.15 : Math.max(1.15, 2.3 - f * 0.24), w = Math.min(1.25, pw - 0.42);
        if (w < 0.55 || y + 1.2 > high) break;
        for (let i = 0; i < n1; i++) {
          const a = from + i * pw + (pw - w) / 2, kk = s + f * 101 + i * 31;
          if (taken(a, y, w) || (side === "side" && rand(kk) < 0.55)) continue;
          if (f === 0 && low < 1.1 && side === "front" && entries.includes(i)) {
            rect(parts.frames, a - 0.1, low, 0.1, 3.02, 0.03, white); rect(parts.frames, a + w, low, 0.1, 3.02, 0.03, white); rect(parts.frames, a - 0.14, low + 2.96, w + 0.28, 0.16, 0.06, white); rect(parts.frames, a, low + 2.2, w, 0.09, 0.03, white);
            doorway(a, low, w, 2.2, white, green, kk);
            hole(a, low + 2.29, w, 0.67, { across: 1, lit: night && rand(kk) < 0.6, seed: kk }, white, night && rand(kk) < 0.6 ? GLOW[1] : PANES[0]);
            decor.door(parts.decor, party, at, a, low, w, n);
            if (b.n) writeNumber(parts.numbers, b.n, a + w + 0.16 + Math.max(0.16, b.n.length * 0.075), low + 1.75, n, (p, q) => at(p, q, SILL + 0.04));
            continue;
          }
          // Under low eaves the window is lower than elsewhere.
          const tall = f ? Math.max(0.9, Math.min(h, high - y - 1)) : h;
          if (!pane(a, y + 0.75, w, tall, 2, kk, 3)) continue;
          // The heavy wooden frame around a sash window, always painted cream.
          for (const x of [a - 0.1, a + w]) rect(parts.frames, x, y + 0.72, 0.1, tall + 0.03, 0.03, white);
          rect(parts.frames, a - 0.1, y + 0.75 + tall, w + 0.2, 0.11, 0.035, white);
          if (shut && f < 2 && pw - w > 0.9) for (const x of [a - 0.52, a + w + 0.08]) rect(parts.frames, x, y + 0.72, 0.44, h + 0.06, SILL + 0.02, green);
          if (side === "front" && rand(kk + 50) < 0.4) decor.windowDecor(parts.decor, party, at, a, y + 0.75, w, h, n, f === 0, kk);
        }
      }
    }

    /** Offices, halls, schools and the like: bands of glass, roller doors, tall windows. */
    function works() {
      const floors = Math.max(1, Math.floor((high + 0.35) / (use === 2 || use === 7 ? 3.3 : 3.8))), step = use === 2 || use === 7 ? 3.3 : 3.8, ground = low < 0.8;
      // A school or an office has a way in on every long side, not only at the street.
      const ways = shops.length ? [] : doors.length ? doors : side === "front" || (width > 12 && use !== 3) ? [from + width * 0.5] : [];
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
        if (ground) for (const x of ways) entrance(Math.max(from + 1.4, Math.min(from + width - 1.4, x)));
        return;
      }
      for (let f = low < 1 ? 0 : Math.ceil(low / step); f < floors; f++) {
        const y = f * step;
        if (use === 2 || use === 7) {
          // One long band per floor.
          const n1 = Math.max(1, Math.round(width / 1.5)), pw = width / n1;
          for (let i = 0; i < n1; i++) if (!taken(from + i * pw, y, pw) && !(f === 0 && ways.length && (doors.length ? doors.some((x) => Math.abs(from + (i + 0.5) * pw - x) < 1.1 + pw / 2) : Math.abs(i + 0.5 - n1 / 2) < 1.2))) pane(from + i * pw + 0.12, y + 0.95, pw - 0.24, 1.55, 1, s + f * 101 + i * 13);
        } else {
          const n1 = Math.max(1, Math.round(width / 3.4)), pw = width / n1;
          for (let i = 0; i < n1; i++) if (!taken(from + i * pw, y, pw) && !(f === 0 && ways.length && (doors.length ? doors.some((x) => Math.abs(from + (i + 0.5) * pw - x) < 1.1 + pw / 2) : i === n1 >> 1))) pane(from + i * pw + 0.4, y + 0.8, pw - 0.8, 2, 3, s + f * 101 + i * 13);
        }
      }
      if (ground) for (const x of ways) entrance(Math.max(from + 1.4, Math.min(from + width - 1.4, x)));
    }
    function entrance(mid: number) {
      if (width < 3 || high - low < 2.8) return;
      hole(mid - 1.1, low, 2.2, 2.45, { across: 2, lit: night, seed: s }, frame, night ? new THREE.Color("#dfe8f2") : PANES[0]);
      if (b.n) writeNumber(parts.numbers, b.n, mid, low + 2.62, n, (p, q) => at(p, q, SILL + 0.04));
    }
  }
}
