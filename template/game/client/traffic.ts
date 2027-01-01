import * as THREE from "three";
import type { GameMap } from "../shared/sim.ts";
import { CONFIG } from "../shared/config.ts";
import { insideRing } from "../shared/places.ts";
import { Network } from "../shared/roads.ts";
import { COATS, People, SPORT, type Look } from "./people.ts";
import { BUS, CARS, pickCar, vehicleMaterials } from "./vehicles.ts";
import { surroundings } from "./reflection.ts";
import { Trams } from "./trams.ts";
import { points, roleOf, type World } from "./world.ts";
import type { Mode } from "./scene.ts";

type Kind = "car" | "bus" | "bike" | "foot";
/** Kinds of people on foot. Runners and vests are there to be mistaken for players. */
const LOOKS: [Look, number][] = [["run", 0.13], ["dog", 0.2], ["vest", 0.1], ["walk", 1]];
/** A point to walk or drive to: where, how fast one may go there, and how fast round the bend at that point. */
interface Stop { x: number; y: number; speed: number; bend: number }
/** One piece of way: points along it, each with the place to keep to the right of the middle and the room around that. */
interface Lane { at: number[]; side: number[]; low: number[]; high: number[]; green: boolean }
interface Mover { /** Seconds of standing behind somebody; after a while one simply walks on. */ wait: number; from: number; to: number; /** What comes next, always some way ahead. */ rail: Stop[]; last: number; speed: number; now: number; x: number; y: number; z: number; heading: number; tint: THREE.Color; pace: number; phase: number; /** Own place across the pavement, and how far to step aside for the player. */ drift: number; dodge: number; /** Which car it is. */ model: number; look: Look; seed: number }

/**
 * How many to keep around the player: [day at 10:00, night at 22:00]. On New Year's Eve many people walk
 * from party to party, and without a crowd nobody could blend in.
 */
const COUNT: Record<Kind, [number, number]> = { car: [22, 12], bus: [2, 1], bike: [8, 5], foot: [26, 24] };
/** Offset to the right of the middle of the way, in metres. */
const SIDE: Record<Kind, number> = { car: 1.7, bus: 0, bike: 0.7, foot: 0.4 };
/** New ones appear between these distances and disappear beyond the last. People on foot stay closer, or they are lost in the distance. */
const RANGE: Record<Kind, [near: number, far: number, gone: number]> = { car: [60, 190, 230], bus: [60, 190, 230], bike: [50, 150, 190], foot: [32, 95, 125] };
/** Try to have at least this many people on foot in plain sight. */
const SHOWN = 6;
/** How far ahead each kind looks, how close to a point counts as there, how fast it can turn (radians a second), and how hard it speeds up and brakes. */
const MOVE: Record<Kind, { ahead: number; close: number; turn: number; up: number; brake: number }> = {
  car: { ahead: 40, close: 2.2, turn: 0.9, up: 2, brake: 4 }, bus: { ahead: 40, close: 3, turn: 0.6, up: 1.2, brake: 3 },
  bike: { ahead: 16, close: 1.3, turn: 1.6, up: 1.2, brake: 3 }, foot: { ahead: 7, close: 0.6, turn: 2.8, up: 1.6, brake: 3.5 },
};
/** What people walk on. */
const DRIVE = ["asphalt", "brickroad", "parking", "busway"];
const HARD = ["footway", "paving", "brickroad", "asphalt", "cycleway", "parking", "busway", "sand"];
/** Marks streets in the walking network, where people keep to the pavement. */
const STREET = 1;

export class Traffic {
  private movers: Record<Kind, Mover[]> = { car: [], bus: [], bike: [], foot: [] };
  private nets: Record<Kind, Network> = { car: new Network(), bus: new Network(), bike: new Network(), foot: new Network() };
  private meshes: { kind: Kind; model: number; mesh: THREE.InstancedMesh }[] = [];
  private readonly people: People;
  readonly trams: Trams;
  private refill = 0;
  private readonly slot: 0 | 1;

  constructor(scene: THREE.Scene, private world: World, private map: GameMap, mode: Mode) {
    this.slot = mode === "night" ? 1 : 0;
    for (const [kind, oneway, speed, flat] of world.ways) {
      this.nets[kind as Kind]?.add(points(flat), Boolean(oneway), kind === "foot" ? 0 : speed);
      // Pavements along streets are not ways of their own in the data.
      if (kind === "car" && speed <= 50) this.nets.foot.add(points(flat), false, STREET);
    }
    this.nets.car.closeStubs(250); this.nets.bike.closeStubs(150); this.nets.foot.closeStubs(60);
    const m = vehicleMaterials(mode === "night", surroundings(mode === "night"));
    const add = (kind: Kind, geo: THREE.BufferGeometry, mat: THREE.Material, model = -1) => {
      const mesh = new THREE.InstancedMesh(geo, mat, COUNT[kind][this.slot]);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.userData.tinted = mat === m.body;
      scene.add(mesh);
      this.meshes.push({ kind, model, mesh });
    };
    CARS.forEach((c, i) => { add("car", c.whole, m.body, i); add("car", c.front, m.front, i); add("car", c.rear, m.rear, i); });
    add("bus", BUS.whole, m.body); add("bus", BUS.front, m.front); add("bus", BUS.rear, m.rear);
    this.trams = new Trams(scene, world, map, mode === "night");
    this.people = new People(scene, COUNT.bike[this.slot] + COUNT.foot[this.slot], mode === "night");
  }

  private spawn(kind: Kind, x: number, y: number, first: boolean) {
    const spots = this.nets[kind].near(x, y, first ? 6 : RANGE[kind][0], RANGE[kind][1]);
    if (!spots.length) return;
    let s = spots[Math.floor(Math.random() * spots.length)];
    if (kind === "foot") for (let i = 0; i < 8 && this.lane(kind, s.from, s.to, s.speed).green; i++) s = spots[Math.floor(Math.random() * spots.length)];
    if (kind === "foot" && !first) {
      // Keep the streets in view alive: when few people can be seen, let the next ones come from the far end.
      const sight = (p: [number, number]) => this.map.walls.clear([x, y], p), shown = this.movers.foot.filter((m) => m.x < 1e8 && !Number.isNaN(m.heading) && sight([m.x, m.y])).length;
      if (shown < SHOWN) for (let i = 0; i < 14; i++) {
        const t = spots[Math.floor(Math.random() * spots.length)], at = this.nets.foot.nodes[t.from];
        const to = this.nets.foot.nodes[t.to], d = Math.hypot(at[0] - x, at[1] - y);
        // Coming this way, so that they pass by instead of walking off.
        if (d > 45 && Math.hypot(to[0] - x, to[1] - y) < d && sight(at) && !this.lane(kind, t.from, t.to, t.speed).green) { s = t; break; }
      }
    }
    const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)], model = pickCar(Math.random());
    let look: Look = "walk";
    if (kind === "foot") { let r = Math.random(); for (const [l, share] of LOOKS) if ((r -= share) <= 0) { look = l; break; } }
    const m: Mover = { from: s.from, to: s.to, rail: [], last: s.speed, wait: 0, now: 0, x: 0, y: 0, z: 0, heading: NaN, phase: Math.random() * 6, pace: 0.85 + Math.random() * 0.3,
      speed: this.top(kind, s.speed), drift: kind === "foot" ? (Math.random() - 0.5) * 1.1 : 0, dodge: 0, tint: kind === "bus" ? new THREE.Color("#c8102e") : pick(kind === "car" ? CARS[model].colors : look === "run" ? SPORT : COATS), model, look, seed: Math.floor(Math.random() * 1e5) };
    m.rail = this.stops(kind, m, s.from, s.to, s.speed);
    this.movers[kind].push(m);
  }

  /** A piece of way with, every few metres, the place to keep to: on the real pavement or path, clear of walls and out of the green. */
  private lane(kind: Kind, from: number, to: number, mark: number): Lane {
    const key = `${kind},${from},${to}`, known = this.lanes.get(key);
    if (known) return known;
    const [ax, ay] = this.nets[kind].nodes[from], [bx, by] = this.nets[kind].nodes[to], len = Math.hypot(bx - ax, by - ay) || 0.01, ux = (bx - ax) / len, uy = (by - ay) / len;
    const n = Math.max(1, Math.round(len / (kind === "foot" ? 2.5 : 4))), lane: Lane = { at: [], side: [], low: [], high: [], green: false };
    const street = kind === "foot" && mark === STREET, wide = kind === "car" ? this.road(from, to) : SIDE[kind];
    let before = NaN, off = 0;
    for (let i = 0; i < n; i++) {
      const at = (len * (i + 0.5)) / n, x = ax + ux * at, y = ay + uy * at;
      let side = wide, low = wide, high = wide;
      if (kind === "foot" || kind === "bike") {
        const good = (d: number, kinds = HARD) => this.on(kinds, x + uy * d, y - ux * d) && this.map.walls.distance(x + uy * d, y - ux * d, 0.45) > 0.4;
        side = 0;
        if (street) {
          // The pavement nearest to where one already walks, on this side of the houses.
          let best = Infinity;
          for (let d = 1.5; d <= 10; d += 0.5) { const cost = Number.isNaN(before) ? d : Math.abs(d - before); if (cost < best && good(d, ["footway", "paving"]) && this.map.walls.clear([x, y], [x + uy * d, y - ux * d])) { best = cost; side = d; } }
          if (best === Infinity) side = [2.4, 1.8, 1.2, 0.6].find((d) => good(d)) ?? 0;
          before = side;
        }
        low = high = side;
        if (good(side)) {
          while (high < side + 1.6 && good(high + 0.3)) high += 0.2;
          while (low > side - 1.6 && good(low - 0.3)) low -= 0.2;
          if (!street) side = Math.min(high, Math.max(low, wide));
        } else off++;
      }
      // Roads narrow and their line is not always in the middle: where the usual place is off the road, the nearest that is on it.
      else if (i > 0 && i < n - 1) {
        const good = (d: number) => this.on(DRIVE, x + uy * d, y - ux * d);
        if (![0, -0.8, 0.8].every((o) => good(wide + o))) for (let d = 0; d < 2.4; d += 0.2) {
          const at = [wide - d, wide + d].find((v) => v > 0.2 && [0, -0.8, 0.8].every((o) => good(v + o)));
          if (at !== undefined) { side = at; break; }
        }
        low = high = side;
      }
      lane.at.push(at); lane.side.push(side); lane.low.push(low); lane.high.push(high);
    }
    // No sudden step to the side.
    if (kind === "car" || kind === "bus") for (let pass = 0; pass < 2; pass++) { const was = [...lane.side]; for (let i = 1; i < n - 1; i++) lane.side[i] = lane.low[i] = lane.high[i] = (was[i - 1] + was[i] * 2 + was[i + 1]) / 4; }
    lane.green = kind === "foot" && off > n * 0.3;
    this.lanes.set(key, lane);
    return lane;
  }
  private readonly lanes = new Map<string, Lane>();

  /** The points of one piece of way for somebody with their own place across it. */
  private stops(kind: Kind, m: { drift: number }, from: number, to: number, mark: number): Stop[] {
    const lane = this.lane(kind, from, to, mark), [ax, ay] = this.nets[kind].nodes[from], [bx, by] = this.nets[kind].nodes[to], len = Math.hypot(bx - ax, by - ay) || 0.01, ux = (bx - ax) / len, uy = (by - ay) / len, speed = this.top(kind, mark);
    return lane.at.map((at, i) => { const d = Math.min(lane.high[i], Math.max(lane.low[i], lane.side[i] + m.drift)); return { x: ax + ux * at + uy * d, y: ay + uy * at - ux * d, speed, bend: 99 }; });
  }

  /** Add the next piece of way, with a corner that stays clear of the houses. False at the end of the road. */
  private extend(kind: Kind, m: Mover): boolean {
    const net = this.nets[kind];
    let go = net.next(m.from, m.to, Math.random());
    if (kind === "foot") for (let i = 0; go && i < 4 && this.lane(kind, m.to, go.to, go.speed).green; i++) go = net.next(m.from, m.to, Math.random());
    if (!go) return false;
    const a = net.nodes[m.from], b = net.nodes[m.to], c = net.nodes[go.to], more = this.stops(kind, m, m.to, go.to, go.speed);
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 0.01, l2 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 0.01, ux = (b[0] - a[0]) / l1, uy = (b[1] - a[1]) / l1, vx = (c[0] - b[0]) / l2, vy = (c[1] - b[1]) / l2;
    const end = m.rail.at(-1) ?? { x: m.x, y: m.y, speed: m.speed, bend: 99 }, start = more[0], cross = ux * vy - uy * vx;
    if (Math.abs(cross) > 0.25) {
      // Where the line one keeps to in this street meets the one in the next.
      const t = ((start.x - end.x) * vy - (start.y - end.y) * vx) / cross, x = end.x + ux * t, y = end.y + uy * t;
      // No further from the crossing than the two lines are from the middle of the road, or a car would swing off it.
      const wide = Math.max(Math.abs((end.x - b[0]) * uy - (end.y - b[1]) * ux), Math.abs((start.x - b[0]) * vy - (start.y - b[1]) * vx));
      if (Math.hypot(x - b[0], y - b[1]) < Math.min(14, 1 + wide * 1.8)) {
        const near = (p: Stop) => Math.hypot(p.x - x, p.y - y) < 3 + wide * 2; // only at this corner, not the bend before it
        while (m.rail.length && near(m.rail.at(-1)!) && (m.rail.at(-1)!.x - x) * ux + (m.rail.at(-1)!.y - y) * uy > -0.3) m.rail.pop();
        while (more.length > 1 && near(more[0]) && (more[0].x - x) * vx + (more[0].y - y) * vy < 0.3) more.shift();
        more.unshift({ x, y, speed: start.speed, bend: 99 });
      }
    }
    const last = m.rail.at(-1) ?? { x: m.x, y: m.y };
    if ((kind === "foot" || kind === "bike") && !this.map.walls.clear([last.x, last.y], [more[0].x, more[0].y])) more.unshift({ x: b[0], y: b[1], speed: start.speed, bend: 99 });
    m.rail.push(...more);
    m.from = m.to; m.to = go.to; m.last = go.speed;
    // How fast each bend can be taken, from how tight it is.
    for (let i = Math.max(1, m.rail.length - more.length - 1); i + 1 < m.rail.length; i++) {
      const [p, q, r] = [m.rail[i - 1], m.rail[i], m.rail[i + 1]], d1 = Math.hypot(q.x - p.x, q.y - p.y), d2 = Math.hypot(r.x - q.x, r.y - q.y);
      const turn = Math.abs(Math.atan2((q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x), (q.x - p.x) * (r.x - q.x) + (q.y - p.y) * (r.y - q.y)));
      const round = Math.min(d1, d2, 5) / (2 * Math.tan(Math.min(turn, 3) / 2)); // radius of the bend
      if (turn > 0.08) q.bend = Math.max(kind === "foot" ? 0.8 : 1.4, Math.min(Math.sqrt(2.2 * round), MOVE[kind].turn * 0.8 * round));
    }
    return true;
  }
  /** How far to the right a car can keep and still have all wheels on the road. */
  private road(from: number, to: number): number {
    const key = `car${from},${to}`, known = this.pavement.get(key);
    if (known !== undefined) return known;
    const [ax, ay] = this.nets.car.nodes[from], [bx, by] = this.nets.car.nodes[to], len = Math.hypot(bx - ax, by - ay) || 1, rx = (by - ay) / len, ry = -(bx - ax) / len;
    let side = 0;
    for (const d of [SIDE.car, 1.3, 0.9, 0.5]) if ([0.15, 0.5, 0.85].every((t) => this.on(["asphalt", "brickroad"], ax + (bx - ax) * t + rx * (d + 0.9), ay + (by - ay) * t + ry * (d + 0.9)))) { side = d; break; }
    // The line on the map may run along the pavement, with the road right next to it.
    const roads = (d: number) => [0.15, 0.5, 0.85].filter((t) => this.on(["asphalt", "brickroad", "parking", "busway"], ax + (bx - ax) * t + rx * d, ay + (by - ay) * t + ry * d)).length;
    if (!side) { let best = roads(0); for (const d of [0.9, -0.9, 1.8, -1.8, 2.7, -2.7, 3.6, -3.6]) if (roads(d) > best) { best = roads(d); side = d; } }
    this.pavement.set(key, side);
    return side;
  }
  private readonly pavement = new Map<string, number>();
  private on(kinds: string[], x: number, y: number) {
    const s = this.world.chunkSize, cell = `${Math.floor(x / 25)},${Math.floor(y / 25)}`;
    if (!this.paved.has(cell)) {
      const i = Math.floor(x / 25) * 25, j = Math.floor(y / 25) * 25, chunk = this.world.chunks[`${Math.floor(x / s)},${Math.floor(y / s)}`];
      this.paved.set(cell, Object.entries(chunk?.ground ?? {}).filter(([k]) => HARD.includes(roleOf(k))).flatMap(([k, polys]) => polys.map((rings) => ({ kind: roleOf(k), rings })).filter(({ rings: [r] }) => {
        // Kept as numbers in a row; only what touches this square is unpacked.
        const p = points(r); let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        for (const [u, v] of p) { if (u < a) a = u; if (u > c) c = u; if (v < b) b = v; if (v > d) d = v; }
        return a <= i + 25 && c >= i && b <= j + 25 && d >= j;
      }).map(({ kind, rings }) => ({ kind, rings: rings.map((r) => points(r)) }))));
    }
    return this.paved.get(cell)!.some(({ kind, rings }) => kinds.includes(kind) && insideRing([x, y], rings[0]) && !rings.slice(1).some((h) => insideRing([x, y], h)));
  }
  private readonly paved = new Map<string, { kind: string; rings: [number, number][][] }[]>();

  private top(kind: Kind, limit: number) { return kind === "foot" ? CONFIG.walkSpeed * 0.95 : kind === "bike" ? 4.8 : (Math.min(limit, 50) / 3.6) * 0.8; }

  update(dt: number, me: { x: number; y: number; z: number }) {
    const first = this.refill === 0;
    dt = Math.min(dt, 0.1);
    if ((this.refill -= dt) <= 0) {
      this.refill = 0.5;
      for (const kind of Object.keys(this.movers) as Kind[]) {
        this.movers[kind] = this.movers[kind].filter((m) => Number.isNaN(m.heading) || Math.hypot(m.x - me.x, m.y - me.y) < RANGE[kind][2]);
        // In a quiet street, somebody who is far off and out of sight goes home, and comes back in view.
        if (kind === "foot" && !first && this.movers.foot.length >= COUNT.foot[this.slot]) {
          const out = this.movers.foot.map((m) => ({ m, seen: this.map.walls.clear([me.x, me.y], [m.x, m.y]) }));
          if (out.filter((o) => o.seen).length < SHOWN) { const gone = out.find((o) => !o.seen && Math.hypot(o.m.x - me.x, o.m.y - me.y) > 45); if (gone) this.movers.foot.splice(this.movers.foot.indexOf(gone.m), 1); }
        }
        for (let i = this.movers[kind].length; i < COUNT[kind][this.slot]; i++) this.spawn(kind, me.x, me.y, first);
      }
    }
    this.trams.update(dt, me, this.trams.any ? [...this.movers.car, ...this.movers.bus, ...this.movers.bike] : []);
    const heavy = [...this.movers.car, ...this.movers.bus, ...(this.trams.bodies() as unknown as Mover[])];
    for (const kind of Object.keys(this.movers) as Kind[]) for (const m of this.movers[kind]) this.step(kind, m, dt, me, heavy);
    this.draw();
  }

  private step(kind: Kind, m: Mover, dt: number, me: { x: number; y: number; z: number }, heavy: Mover[]) {
    const how = MOVE[kind];
    if (Number.isNaN(m.heading)) {
      const [p] = m.rail;
      this.extend(kind, m);
      const q = m.rail.find((r) => Math.hypot(r.x - p.x, r.y - p.y) > 0.5);
      m.x = p.x; m.y = p.y; m.speed = p.speed; m.z = this.map.surface.height(p.x, p.y, 10) ?? 0;
      m.heading = q ? Math.atan2(q.y - p.y, q.x - p.x) : 0; m.now = m.speed * m.pace;
      return;
    }
    // Points already reached or passed; there is always enough of the way ahead to brake in time for a bend.
    const reach = how.close + (kind === "car" || kind === "bus" ? m.now * 0.3 : 0), cos = Math.cos(m.heading), sin = Math.sin(m.heading);
    while (m.rail.length) { const [p] = m.rail, dx = p.x - m.x, dy = p.y - m.y, d = Math.hypot(dx, dy); if (d < reach || (d < reach * 3 && dx * cos + dy * sin < 0 && m.rail.length > 1)) m.rail.shift(); else break; }
    for (let i = 0; i < 40; i++) {
      let long = 0, x = m.x, y = m.y;
      for (const p of m.rail) { long += Math.hypot(p.x - x, p.y - y); x = p.x; y = p.y; }
      if (m.rail.length > 1 && long > how.ahead) break;
      if (!this.extend(kind, m)) break;
    }
    if (!m.rail.length) { m.heading = 0; m.x = 1e9; return; } // end of the road: replaced at the next refill
    m.speed = m.rail[0].speed;
    // Slow down for whoever is right ahead: the player for everybody, other vehicles for cars.
    let goal = m.speed * m.pace * (m.look === "run" ? 2 : 1);
    {
      const cx = Math.cos(m.heading), cy = Math.sin(m.heading), sight = kind === "foot" ? 1.2 : 4 + m.now * 0.9, wide = kind === "foot" ? 0.6 : 1.5;
      const ahead = (o: { x: number; y: number; z: number }, extra: number) => {
        const dx = o.x - m.x, dy = o.y - m.y, f = dx * cx + dy * cy;
        return f > 0.3 && f < sight + extra && Math.abs(-dx * cy + dy * cx) < wide && Math.abs(o.z - m.z) < 2;
      };
      if (kind === "foot" || kind === "bike") {
        // The player never holds anybody up: people walk and ride around them. And they keep their distance from
        // whoever goes the same way in front, or they would all end up in one spot.
        const gap = kind === "bike" ? 3.4 : 1.3;
        // Two who let each other go first would stand there for ever.
        if (m.wait >= 1.5 || m.now < 0.15) m.wait = m.wait > 4 ? 0 : m.wait + dt; else m.wait = 0;
        if (m.wait < 1.5) for (const o of this.movers[kind]) {
          if (o === m || o.x > 1e8) continue;
          const dx = o.x - m.x, dy = o.y - m.y;
          if (Math.abs(dx) > gap || Math.abs(dy) > gap) continue;
          const f = dx * cx + dy * cy, d = Math.hypot(dx, dy);
          // Two in the very same place: the one with the higher number waits.
          if (d < gap && Math.abs(-dx * cy + dy * cx) < 0.7 && Math.cos(o.heading - m.heading) > 0.3 && (f > 0.05 || (f > -0.05 && o.seed > m.seed))) goal = Math.min(goal, d < gap * 0.55 ? 0 : o.now * 0.85);
        }
        const near = Math.hypot(me.x - m.x, me.y - m.y) < (kind === "bike" ? 7 : 3.2) && (me.x - m.x) * cx + (me.y - m.y) * cy > -0.4, left = -(me.x - m.x) * cy + (me.y - m.y) * cx > 0;
        m.dodge += ((near && Math.abs(me.z - m.z) < 2 ? (left ? 1.1 : -1.1) : 0) - m.dodge) * Math.min(1, dt * 3);
      } else if (ahead(me, kind === "bus" ? 5 : 2)) goal = 0;
      else if (kind === "car" || kind === "bus") for (const o of heavy) if (o !== m && ahead(o, 4) && Math.cos(o.heading - m.heading) > 0.3) { goal = Math.min(goal, o.now * 0.8); break; }
    }
    for (let i = 0, d = 0, x = m.x, y = m.y; i < m.rail.length && d < how.ahead; i++) {
      const p = m.rail[i]; d += Math.hypot(p.x - x, p.y - y); x = p.x; y = p.y;
      goal = Math.min(goal, Math.sqrt(p.bend ** 2 + 2 * how.brake * 0.6 * Math.max(0, d - reach)));
    }
    // Aim a little aside to let the player through, but not into a wall or the green.
    let { x: tx, y: ty } = m.rail[0];
    if (Math.abs(m.dodge) > 0.05) { const x = m.x + cos * 0.8 + sin * m.dodge, y = m.y + sin * 0.8 - cos * m.dodge; if (this.on(HARD, x, y) && this.map.walls.distance(x, y, 0.5) > 0.4) { tx = x + cos * 0.8; ty = y + sin * 0.8; } }
    const way = Math.atan2(ty - m.y, tx - m.x), off = Math.atan2(Math.sin(way - m.heading), Math.cos(way - m.heading));
    if (Math.abs(off) > 0.6) goal = Math.min(goal, Math.max(kind === "foot" ? 0.35 : 1.1, goal * Math.cos(off)));
    // Everything moves the way it faces, at its own speed: nobody is ever pulled to another place.
    m.now += Math.max(-how.brake * dt, Math.min(how.up * dt, goal - m.now));
    m.heading += Math.max(-how.turn, Math.min(how.turn, off * 4)) * dt;
    m.x += Math.cos(m.heading) * m.now * dt;
    m.y += Math.sin(m.heading) * m.now * dt;
    if (kind === "foot" || kind === "bike") {
      // Brushing past a corner: gently away from the wall.
      const p = { x: m.x, y: m.y }; this.map.walls.resolve(p, 0.3);
      const d = Math.hypot(p.x - m.x, p.y - m.y); if (d > 1e-4) { const k = Math.min(1, dt / d); m.x += (p.x - m.x) * k; m.y += (p.y - m.y) * k; }
    }
    m.z = this.map.surface.height(m.x, m.y, m.z) ?? m.z;
    m.phase += m.now * dt * (kind === "bike" ? 1.6 : m.look === "run" ? 2.1 : 3.3);
  }

  private draw() {
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    const there = (m: Mover) => m.x < 1e8 && !Number.isNaN(m.heading);
    for (const { kind, model, mesh } of this.meshes) {
      let i = 0;
      for (const m of this.movers[kind]) {
        if (!there(m) || (model >= 0 && m.model !== model)) continue;
        mesh.setMatrixAt(i, mat.compose(pos.set(m.x, m.z, -m.y), q.setFromAxisAngle(up, m.heading), one));
        if (mesh.userData.tinted) mesh.setColorAt(i, m.tint);
        i++;
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.people.begin();
    for (const kind of ["foot", "bike"] as const) for (const m of this.movers[kind]) if (there(m)) this.people.add({ x: m.x, y: m.y, z: m.z, heading: m.heading, speed: m.now, phase: m.phase, seed: m.seed, coat: m.tint, look: m.look, bike: kind === "bike", crouch: false });
    this.people.end();
  }
}
