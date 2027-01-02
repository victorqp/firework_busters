/**
 * Watches passers-by, cyclists and cars the way a player does who strolls around: does anybody shoot forward, spin
 * round, walk through a wall or through the green? Prints the counts and the places as JSON.
 * Usage: tools/crowd.ts [region] [walks] [seconds]
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Pt } from "../template/game/shared/places.ts";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const THREE = await import("three");
const { Traffic } = await import("../template/game/client/traffic.ts");
const { toGameMap } = await import("../template/game/client/mapdata.ts");
const { points, roleOf } = await import("../template/game/client/world.ts");
const { insideRing } = await import("../template/game/shared/places.ts");

const region = process.argv[2] ?? "meerhoven", walks = Number(process.argv[3] ?? 12), seconds = Number(process.argv[4] ?? 90), DT = 1 / 20;
const world = JSON.parse(gunzipSync(readFileSync(`data/regions/${region}/world.json.gz`)).toString()), map = toGameMap(world);
let seed = 7;
Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const HARD = ["footway", "paving", "brickroad", "asphalt", "cycleway", "parking", "busway", "sand"], size = world.chunkSize, cache = new Map<string, { kind: string; ring: Pt[]; holes: Pt[][]; box: number[] }[]>();
const box = (r: Pt[]) => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
function on(only: string, x: number, y: number) { return hard(x, y, only); }
function hard(x: number, y: number, only = "") {
  const id = `${Math.floor(x / size)},${Math.floor(y / size)}`;
  if (!cache.has(id)) cache.set(id, Object.keys(world.chunks[id]?.ground ?? {}).filter((k) => HARD.includes(roleOf(k))).flatMap((k) => world.chunks[id].ground[k].map((rings: number[][]) => { const [ring, ...holes] = rings.map((r) => points(r) as Pt[]); return { kind: roleOf(k), ring, holes, box: box(ring) }; })));
  return cache.get(id)!.some((g) => (!only || g.kind === only) && x >= g.box[0] && y >= g.box[1] && x <= g.box[2] && y <= g.box[3] && insideRing([x, y], g.ring) && !g.holes.some((h) => insideRing([x, y], h)));
}
/** Paths without a surface of their own on the map: whoever keeps to the line is on the path. */
const paths = new Map<string, [Pt, Pt][]>(), streets = new Map<string, [Pt, Pt][]>();
for (const [kind, , , flat] of world.ways) { const lines = kind === "car" ? streets : kind === "bus" || kind === "tram" ? new Map() : paths, l = points(flat) as Pt[]; for (let i = 0; i + 1 < l.length; i++) { const n = Math.ceil(Math.hypot(l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]) / 10) || 1, seen = new Set<string>(); for (let k = 0; k <= n; k++) { const c = `${Math.floor((l[i][0] + ((l[i + 1][0] - l[i][0]) * k) / n) / 20)},${Math.floor((l[i][1] + ((l[i + 1][1] - l[i][1]) * k) / n) / 20)}`; if (seen.has(c)) continue; seen.add(c); if (!lines.has(c)) lines.set(c, []); lines.get(c)!.push([l[i], l[i + 1]]); } } }
const onPath = (x: number, y: number, reach: number, lines = paths) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, b] of lines.get(`${Math.floor(x / 20) + i},${Math.floor(y / 20) + j}`) ?? []) { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); if (Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < reach) return true; } return false; };

/** On the carriageway and on nothing else, and whether there is a pavement to walk on instead. */
const WALK = ["footway", "paving"], onRoad = (x: number, y: number) => ["asphalt", "brickroad", "parking", "busway"].some((k) => on(k, x, y)) && ![...WALK, "cycleway"].some((k) => on(k, x, y));
const pavementNear = (x: number, y: number, h: number) => { for (let d = 0.5; d <= 7; d += 0.5) for (const s of [-1, 1]) { const p = (q: number): Pt => [x + Math.cos(h) * q - Math.sin(h) * d * s, y + Math.sin(h) * q + Math.cos(h) * d * s]; if ([-2, 0, 2].every((q) => WALK.some((k) => on(k, ...p(q)))) && map.walls.clear([x, y], p(0)) && map.walls.distance(...p(0), 0.4) > 0.35) return true; } return false; };
const sum: Record<string, Record<string, number>> = {}, found: Record<string, number[][]> = {};
const add = (kind: string, what: string, m?: any) => { (sum[kind] ??= {})[what] = (sum[kind][what] ?? 0) + 1; if (m && (found[`${kind} ${what}`] ??= []).length < 400) found[`${kind} ${what}`].push([Math.round(m.x), Math.round(m.y)]); };
const open = map.nav.nodes.filter(([x, y]: Pt) => insideRing([x, y], points(world.area ?? world.border ?? []) as Pt[]) || !(world.area ?? world.border));
for (let n = 0; n < walks; n++) {
  const traffic: any = new Traffic(new THREE.Scene(), world, map, n % 2 ? "day" : "night"), start = open[Math.floor(Math.random() * open.length)], me = { x: start[0], y: start[1], z: 0 };
  let from = map.nav.nearest(me.x, me.y), to = map.nav.next(from, from, Math.random())?.to ?? from;
  const last = new Map<any, any>();
  for (let t = 0; t < seconds; t += DT) {
    // The player strolls along the streets, and now and then stands still.
    if (t % 30 < 22) { const [x, y] = map.nav.nodes[to], d = Math.hypot(x - me.x, y - me.y), s = Math.min(d, 1.7 * DT); if (d < 0.3) { const go = map.nav.next(from, to, Math.random()); if (go) { from = to; to = go.to; } } else { me.x += ((x - me.x) / d) * s; me.y += ((y - me.y) / d) * s; } }
    me.z = map.surface.height(me.x, me.y, me.z) ?? 0;
    traffic.update(DT, me);
    for (const kind of ["foot", "bike", "car", "bus"]) for (const m of traffic.movers[kind]) {
      if (m.x > 1e8 || Number.isNaN(m.heading)) { last.delete(m); continue; }
      const p = last.get(m); last.set(m, { x: m.x, y: m.y, h: m.heading, v: p ? Math.hypot(m.x - p.x, m.y - p.y) / DT : NaN });
      if (!p) continue;
      const v = Math.hypot(m.x - p.x, m.y - p.y) / DT, turn = Math.abs(Math.atan2(Math.sin(m.heading - p.h), Math.cos(m.heading - p.h))) / DT, top = m.speed * m.pace * (m.look === "run" ? 2 : 1);
      add(kind, "seen"); m.long = (m.long ?? 0) + v * DT;
      if (v > top * 1.25 + 0.2) add(kind, "too fast", m);
      if (Number.isFinite(p.v) && Math.abs(v - p.v) / DT > 9) add(kind, "jerk", m);
      if (turn > (kind === "foot" ? 4 : kind === "bike" ? 2.2 : 1.4)) add(kind, "spin", m);
      if (v > 0.5 && Math.abs(Math.atan2(Math.sin(Math.atan2(m.y - p.y, m.x - p.x) - m.heading), Math.cos(Math.atan2(m.y - p.y, m.x - p.x) - m.heading))) > 0.7) add(kind, "sideways", m);
      if (!map.walls.clear([p.x, p.y], [m.x, m.y])) add(kind, "through a wall", m);
      // Twenty seconds on: who has not moved is stuck, and who is back again walks up and down a dead end.
      const o = (m.was ??= { x: m.x, y: m.y, t }); if (t - o.t >= 20) { add(kind, "in twenty seconds"); if (m.long < 4) add(kind, "stood still", m); else if (Math.hypot(m.x - o.x, m.y - o.y) < (kind === "foot" ? 4 : 8)) add(kind, "came back", m); m.was = undefined; m.long = 0; }
      if (kind === "car" && Math.round(t / DT) % 10 === 0) { add(kind, "cars"); if (!onPath(m.x, m.y, 5, streets)) add(kind, "off its course", m); }
      if (kind === "car" && Math.round(t / DT) % 10 === 0 && !["asphalt", "brickroad", "parking", "busway"].some((k) => on(k, m.x, m.y))) add(kind, "beside the road", m);
      if (Math.round(t / DT) % 10 === 0) {
        add(kind, "looked at");
        if (kind !== "foot" && m.now < 0.3 && Math.hypot(m.x - me.x, m.y - me.y) < 8) add(kind, "held up", m);
        if (kind === "foot" && traffic.movers.foot.filter((o: any) => o !== m && o.x < 1e8 && Math.hypot(o.x - m.x, o.y - m.y) < 7).length >= 4) add(kind, "in a bunch", m);
        if (map.walls.distance(m.x, m.y, 0.3) < 0.2) add(kind, "in a wall", m);
        if (kind === "foot") {
          // Across a road is a crossing; along it, for longer than any road is wide, is a walk on the carriageway.
          const r = m.road ??= { long: 0, x: m.x, y: m.y }, out = onRoad(m.x, m.y); r.long = out ? r.long + Math.hypot(m.x - r.x, m.y - r.y) : 0; r.x = m.x; r.y = m.y;
          if (out) { add(kind, "on the road", m); if (r.long > 9) add(kind, pavementNear(m.x, m.y, m.heading) ? "along the road beside a pavement" : "along a road without pavement", m); if (r.long > 9 && [-1.3, 0, 1.3].every((d) => { const x = m.x - Math.sin(m.heading) * d, y = m.y + Math.cos(m.heading) * d; return onRoad(x, y) && !on("parking", x, y); })) add(kind, "in the middle of a road", m); }
        }
        if ((kind === "foot" || kind === "bike") && !hard(m.x, m.y) && !onPath(m.x, m.y, 0.9)) add(kind, "in the green", m);
      }
    }
  }
}
console.log(JSON.stringify({ sum, found }));
