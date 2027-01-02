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
interface Lane { at: number[]; side: number[]; low: number[]; high: number[]; /** What one walks on: 0 a pavement or path, 1 a cycle path, 2 the edge of a road, 3 the green. */ rank: number; /** The side of the street, 1 for right. */ hand: number; /** Too short to have a pavement of its own, such as the mouth of a side street. */ bare: boolean }
interface Mover { /** How far to the left somebody who stands in the road has to be passed. */ swerve?: number; /** The side of the street somebody walks on, and how far from its middle. */ hand: number; off: number; /** Has turned round at the end of a pavement before; nobody paces up and down. */ turned?: boolean; /** Seconds of standing behind somebody; after a while one simply walks on. */ wait: number; from: number; to: number; /** What comes next, always some way ahead. */ rail: Stop[]; last: number; speed: number; now: number; x: number; y: number; z: number; heading: number; tint: THREE.Color; pace: number; phase: number; /** Own place across the pavement, and how far to step aside for the player. */ drift: number; dodge: number; /** Which car it is. */ model: number; look: Look; seed: number }

/**
 * How many to keep around the player: [day at 10:00, night at 22:00]. On New Year's Eve many people walk
 * from party to party. This many only where it is busy: between shops, or along a main road. QUIET is for a street with just homes.
 */
const COUNT: Record<Kind, [number, number]> = { car: [22, 12], bus: [2, 1], bike: [8, 5], foot: [26, 24] };
const QUIET: Record<Kind, [number, number]> = { car: [6, 4], bus: [1, 1], bike: [3, 2], foot: [7, 9] };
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
/** Where people on foot belong, and the carriageway, which they only cross. */
const WALK = ["footway", "paving"], CARS_ONLY = ["asphalt", "brickroad", "parking", "busway"], OFF_ROAD = HARD.filter((k) => !CARS_ONLY.includes(k));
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
    for (const [kind, oneway, speed, flat, shut] of world.ways) {
      if (kind === "car" && speed > 30) this.main.push(points(flat) as [number, number][]);
      this.nets[kind as Kind]?.add(points(flat), Boolean(oneway), kind === "foot" ? 0 : speed);
      // Pavements along streets are not ways of their own in the data.
      if (kind === "car" && speed <= 50 && !shut) this.nets.foot.add(points(flat), false, STREET);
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
    const hand = Math.random() < 0.5 ? 1 : -1, rank = (t: { from: number; to: number; speed: number }) => this.lane(kind, t.from, t.to, t.speed, hand).rank;
    if (kind === "foot") for (let i = 0; i < 12 && rank(s) > 0; i++) { const t = spots[Math.floor(Math.random() * spots.length)]; if (rank(t) < rank(s)) s = t; }
    if (kind === "foot" && !first) {
      // Keep the streets in view alive: when few people can be seen, let the next ones come from the far end.
      const sight = (p: [number, number]) => this.map.walls.clear([x, y], p), shown = this.movers.foot.filter((m) => m.x < 1e8 && sight(Number.isNaN(m.heading) ? [m.rail[0].x, m.rail[0].y] : [m.x, m.y])).length; // also those of this very moment
      if (shown < SHOWN) for (let i = 0; i < 14; i++) {
        const t = spots[Math.floor(Math.random() * spots.length)], at = this.nets.foot.nodes[t.from];
        const to = this.nets.foot.nodes[t.to], d = Math.hypot(at[0] - x, at[1] - y);
        // Coming this way, so that they pass by instead of walking off.
        if (d > 45 && Math.hypot(to[0] - x, to[1] - y) < d && sight(at) && rank(t) <= Math.max(rank(s), i > 9 ? 2 : 0)) { s = t; break; }
      }
    }
    // Nobody starts out on a road without a pavement; the next try is half a second away.
    if (kind === "foot" && rank(s) === 2) return;
    const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)], model = pickCar(Math.random());
    let look: Look = "walk";
    if (kind === "foot") { let r = Math.random(); for (const [l, share] of LOOKS) if ((r -= share) <= 0) { look = l; break; } }
    const m: Mover = { hand, off: 0, from: s.from, to: s.to, rail: [], last: s.speed, wait: 0, now: 0, x: 0, y: 0, z: 0, heading: NaN, phase: Math.random() * 6, pace: 0.85 + Math.random() * 0.3,
      speed: this.top(kind, s.speed), drift: kind === "foot" ? (Math.random() - 0.5) * 1.1 : 0, dodge: 0, tint: kind === "bus" ? new THREE.Color("#c8102e") : pick(kind === "car" ? CARS[model].colors : look === "run" ? SPORT : COATS), model, look, seed: Math.floor(Math.random() * 1e5) };
    m.rail = this.stops(kind, m, s.from, s.to, s.speed);
    // Not in a bunch: the next try is half a second away, somewhere else.
    if (kind === "foot") { const [p] = m.rail; if (this.movers.foot.some((o) => { const q = Number.isNaN(o.heading) ? o.rail[0] : o; return Math.hypot(q.x - p.x, q.y - p.y) < 9; })) return; }
    this.movers[kind].push(m);
  }

  /** A piece of way with, every few metres, the place to keep to: on the real pavement or path, clear of walls and out of the green. */
  private lane(kind: Kind, from: number, to: number, mark: number, hand = 0): Lane {
    const street = kind === "foot" && mark === STREET, key = `${kind},${from},${to},${hand}`, known = this.lanes.get(key);
    if (known) return known;
    const [ax, ay] = this.nets[kind].nodes[from], [bx, by] = this.nets[kind].nodes[to], len = Math.hypot(bx - ax, by - ay) || 0.01, ux = (bx - ax) / len, uy = (by - ay) / len;
    const n = Math.max(1, Math.round(len / (kind === "foot" ? 2.5 : 4))), lane: Lane = { at: [], side: [], low: [], high: [], rank: 0, hand, bare: false };
    if (street) { this.pavementLane(lane, ax, ay, ux, uy, len, n, hand || 1); this.lanes.set(key, lane); return lane; }
    const wide = kind === "car" ? this.road(from, to) : SIDE[kind];
    let off = 0, driven = 0;
    for (let i = 0; i < n; i++) {
      const at = (len * (i + 0.5)) / n, x = ax + ux * at, y = ay + uy * at;
      let side = wide, low = wide, high = wide;
      if (kind === "foot" || kind === "bike") {
        const good = (d: number, kinds = HARD) => this.on(kinds, x + uy * d, y - ux * d) && this.map.walls.distance(x + uy * d, y - ux * d, 0.45) > 0.4;
        side = 0;
        // The line of a path may be drawn a little beside it, on the road it runs along.
        if (kind === "foot" && this.driven(x, y)) { const d = [0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.4, -2.4, 3, -3].find((d) => good(d, WALK) && !this.driven(x + uy * d, y - ux * d)); if (d !== undefined) side = d; else driven++; }
        low = high = side;
        if (good(side)) {
          // To the side as far as the same kind of ground goes: nobody steps off the pavement into the road.
          const kinds = kind === "foot" && !this.driven(x + uy * side, y - ux * side) ? OFF_ROAD : HARD, room = (d: number) => good(d, kinds) && (kinds === HARD || !this.driven(x + uy * d, y - ux * d));
          while (high < side + 1.6 && room(high + 0.3)) high += 0.2;
          while (low > side - 1.6 && room(low - 0.3)) low -= 0.2;
          side = Math.min(high, Math.max(low, side ? side : wide));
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
    if (kind === "foot") lane.rank = off > n * 0.3 ? 3 : driven > n * 0.5 && (driven * len) / n > 6 ? 2 : 0;
    // A path that is drawn on a road: along it as along a street.
    if (lane.rank === 2) { lane.at = []; lane.side = []; lane.low = []; lane.high = []; this.pavementLane(lane, ax, ay, ux, uy, len, n, hand || 1); }
    this.lanes.set(key, lane);
    return lane;
  }
  private readonly lanes = new Map<string, Lane>();

  /** On the part of the street that is for cars, and on nothing else. */
  private driven(x: number, y: number) { return this.on(CARS_ONLY, x, y) && !this.on(WALK, x, y) && !this.on(["cycleway"], x, y); }

  /** Where to walk along a street: on the pavement of the side one is on, or else of the other side; without any pavement
   * on the cycle path; and where there is nothing but road, such as a lane in the woods, along its very edge. */
  private pavementLane(lane: Lane, ax: number, ay: number, ux: number, uy: number, len: number, n: number, hand: number) {
    const spot = (at: number, d: number): [number, number] => [ax + ux * at + uy * d, ay + uy * at - ux * d], ats = Array.from({ length: n }, (_, i) => (len * (i + 0.5)) / n);
    const fits = (at: number, d: number, kinds: string[]) => { const [x, y] = spot(at, d); return this.on(kinds, x, y) && !this.driven(x, y) && this.map.walls.distance(x, y, 0.45) > 0.4; };
    // An island between two lanes is paved as well, but nobody walks along on it: there is road again behind it.
    const island = (at: number, d: number) => { if (this.on(["footway", "cycleway"], ...spot(at, d))) return false; for (let k = 1; k <= 6; k++) { const p = spot(at, d + k * Math.sign(d)); if (this.on(["asphalt", "brickroad", "busway"], ...p) && this.driven(...p)) return true; } return false; };
    const search = (kinds: string[], side: number) => {
      let before = NaN;
      return ats.map((at) => {
        let best = Infinity, found = NaN;
        for (let d = 1; d <= 12; d += 0.5) { const cost = Number.isNaN(before) ? d : Math.abs(d - before); if (cost < best && fits(at, d * side, kinds) && !island(at, d * side) && this.map.walls.clear(spot(at, 0), spot(at, d * side))) { best = cost; found = d; } }
        if (!Number.isNaN(found)) before = found;
        return found * side;
      });
    };
    let places: number[] = [], kinds = WALK;
    // Where a side street or a way in interrupts the pavement, one walks straight on.
    const whole = (p: number[]) => p.map((d, i) => { if (!Number.isNaN(d)) return d; for (let k = 1; k < n; k++) for (const j of [i - k, i + k]) if (p[j] !== undefined && !Number.isNaN(p[j])) return p[j]; return 0; });
    // How much of it there is; a pavement that ends in the green is none.
    const share = (p: number[]) => (whole(p).filter((d, i) => this.on(HARD, ...spot(ats[i], d))).length < n * 0.85 ? 0 : p.filter((d) => !Number.isNaN(d)).length / n);
    for (const [rank, on] of [[0, WALK], [1, ["cycleway"]]] as [number, string[]][]) {
      const same = search(on, hand), other = share(same) >= 0.6 ? [] : search(on, -hand), pick = share(same) >= 0.6 || share(same) >= share(other) ? same : other;
      if (share(pick) < 0.4) continue;
      places = pick; kinds = on; lane.rank = rank; lane.hand = pick === same ? hand : -hand;
      break;
    }
    if (!places.length) {
      lane.rank = 2; lane.bare = len < 14; kinds = [];
      if (lane.bare && [1, -1].some((side) => share(search(WALK, side)) > 0)) lane.rank = 1; // the middle of a roundabout has none
      places = ats.map((at) => { let edge = 0; for (let d = 0.25; d <= 12; d += 0.25) { const [x, y] = spot(at, d * hand); if (!this.on(CARS_ONLY, x, y) || this.map.walls.distance(x, y, 0.45) <= 0.4) break; edge = d; } return Math.max(0, edge - 0.3) * hand; });
      // One line along the road, not in and out of every bay and gateway.
      const clear = places.map(Math.abs).filter((d) => d > 0.4), line = clear.length ? Math.min(...clear) * hand : 0;
      places = places.map((d) => (Math.abs(d) > 0.4 ? line : d));
    }
    places = whole(places);
    ats.forEach((at, i) => {
      const side = places[i]; let low = side, high = side;
      if (kinds.length && fits(at, side, kinds)) { while (high < side + 1.6 && fits(at, high + 0.3, kinds)) high += 0.2; while (low > side - 1.6 && fits(at, low - 0.3, kinds)) low -= 0.2; }
      lane.at.push(at); lane.side.push(side); lane.low.push(low); lane.high.push(high);
    });
  }

  /** The points of one piece of way for somebody with their own place across it. */
  private stops(kind: Kind, m: { drift: number; hand: number; off: number }, from: number, to: number, mark: number): Stop[] {
    const lane = this.lane(kind, from, to, mark, m.hand), [ax, ay] = this.nets[kind].nodes[from], [bx, by] = this.nets[kind].nodes[to], len = Math.hypot(bx - ax, by - ay) || 0.01, ux = (bx - ax) / len, uy = (by - ay) / len, speed = this.top(kind, mark);
    // Past the mouth of a side street one keeps the line of the pavement.
    const line = lane.bare && Math.abs(m.off) > 0.5 && lane.at.every((at) => { const x = ax + ux * at + uy * m.off, y = ay + uy * at - ux * m.off; return this.on(HARD, x, y) && this.map.walls.distance(x, y, 0.45) > 0.4; });
    if (kind === "foot" && (mark === STREET || Math.abs(lane.side[0]) > 1) && !lane.bare) { m.hand = lane.hand; m.off = lane.side.at(-1)!; }
    return lane.at.map((at, i) => { const d = line ? m.off : Math.min(lane.high[i], Math.max(lane.low[i], lane.side[i] + m.drift)); return { x: ax + ux * at + uy * d, y: ay + uy * at - ux * d, speed, bend: 99 }; });
  }

  /** Add the next piece of way, with a corner that stays clear of the houses. False at the end of the road. */
  private extend(kind: Kind, m: Mover): boolean {
    const net = this.nets[kind];
    let go = net.next(m.from, m.to, Math.random());
    // At a crossing people take a way with a pavement if there is one.
    if (kind === "foot" && go) { const rank = (g: { to: number; speed: number }) => this.lane(kind, m.to, g.to, g.speed, m.hand).rank; for (let i = 0; i < 8 && rank(go) > 0; i++) { const other = net.next(m.from, m.to, Math.random()); if (other && rank(other) < rank(go)) go = other; }
      // Where the pavement ends and only the road goes on, most turn round, on the same side of the street.
      const here = this.lane(kind, m.from, m.to, m.last, m.hand); if (rank(go) === 2 && here.rank < 2 && Math.random() < (m.turned ? 0.3 : 0.85)) { m.turned = true; go = { to: m.from, speed: m.last }; m.hand = -m.hand; } }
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

  /** How many of a kind belong around here. */
  private wanted(kind: Kind, me: { x: number; y: number }): number {
    if (Math.hypot(me.x - this.place.x, me.y - this.place.y) > 30) {
      const s = this.world.chunkSize, i = Math.floor(me.x / s), j = Math.floor(me.y / s); let shops = 0, main = false;
      for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const h of this.world.chunks[`${a},${b}`]?.buildings ?? []) for (const p of h.p ?? []) if (Math.hypot(p[1] / 100 - me.x, p[2] / 100 - me.y) < 110) shops++;
      for (const w of this.main) for (let k = 0; k < w.length && !main; k++) main = Math.hypot(w[k][0] - me.x, w[k][1] - me.y) < 110;
      this.place = { x: me.x, y: me.y, walk: Math.min(1, shops / 12), ride: Math.max(main ? 1 : 0, Math.min(1, shops / 12)) };
    }
    const lively = kind === "foot" ? this.place.walk : this.place.ride;
    return Math.round(QUIET[kind][this.slot] + (COUNT[kind][this.slot] - QUIET[kind][this.slot]) * lively);
  }
  private place = { x: Infinity, y: 0, walk: 0, ride: 0 };
  /** Roads where one may drive faster than thirty. */
  private readonly main: [number, number][][] = [];

  update(dt: number, me: { x: number; y: number; z: number }) {
    const first = this.refill === 0;
    dt = Math.min(dt, 0.1);
    if ((this.refill -= dt) <= 0) {
      this.refill = 0.5;
      for (const kind of Object.keys(this.movers) as Kind[]) {
        this.movers[kind] = this.movers[kind].filter((m) => Number.isNaN(m.heading) || Math.hypot(m.x - me.x, m.y - me.y) < RANGE[kind][2]);
        const wanted = this.wanted(kind, me);
        // Out of a shopping street into a quiet one: whoever is out of sight does not come along.
        if (this.movers[kind].length > wanted) { const gone = this.movers[kind].find((m) => Math.hypot(m.x - me.x, m.y - me.y) > 40 && !this.map.walls.clear([me.x, me.y], [m.x, m.y])) ?? this.movers[kind].find((m) => Math.hypot(m.x - me.x, m.y - me.y) > RANGE[kind][1]); if (gone) this.movers[kind].splice(this.movers[kind].indexOf(gone), 1); }
        // In a quiet street, somebody who is far off and out of sight goes home, and comes back in view.
        if (kind === "foot" && !first && this.movers.foot.length >= wanted) {
          const out = this.movers.foot.map((m) => ({ m, seen: this.map.walls.clear([me.x, me.y], [m.x, m.y]) }));
          if (out.filter((o) => o.seen).length < Math.min(SHOWN, Math.ceil(wanted / 3))) { const gone = out.find((o) => !o.seen && Math.hypot(o.m.x - me.x, o.m.y - me.y) > 45); if (gone) this.movers.foot.splice(this.movers.foot.indexOf(gone.m), 1); }
        }
        for (let i = this.movers[kind].length; i < wanted; i++) this.spawn(kind, me.x, me.y, first);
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
        const near = Math.hypot(me.x - m.x, me.y - m.y) < (kind === "bike" ? 9 : 3.2) && (me.x - m.x) * cx + (me.y - m.y) * cy > -0.4, left = -(me.x - m.x) * cy + (me.y - m.y) * cx > 0;
        m.dodge += ((near && Math.abs(me.z - m.z) < 2 ? (left ? 1 : -1) * (kind === "bike" ? 1.5 : 1.1) : 0) - m.dodge) * Math.min(1, dt * 3);
      } else if (ahead(me, kind === "bus" ? 5 : 3)) {
        // Somebody stands in the road: round them on the side with more room. When there is none, on at a walking pace; see push().
        const across = -(me.x - m.x) * cy + (me.y - m.y) * cx, room = (s: number) => [3, 6, 9].every((f) => { const x = me.x + cx * (f - 6) - cy * s * 2.3, y = me.y + cy * (f - 6) + cx * s * 2.3; return this.on(["asphalt", "brickroad", "busway"], x, y) && !heavy.some((o) => o !== m && Math.hypot(o.x - x, o.y - y) < 3.5); });
        const side = across > 0 ? [-1, 1] : [1, -1], way = side.find(room);
        m.swerve = way === undefined ? 0 : across + way * 2.3;
        goal = Math.min(goal, way === undefined ? 1.1 : 3.2);
      }
      else if (kind === "car" || kind === "bus") for (const o of heavy) if (o !== m && ahead(o, 4) && Math.cos(o.heading - m.heading) > 0.3) { goal = Math.min(goal, o.now * 0.8); break; }
    }
    for (let i = 0, d = 0, x = m.x, y = m.y; i < m.rail.length && d < how.ahead; i++) {
      const p = m.rail[i]; d += Math.hypot(p.x - x, p.y - y); x = p.x; y = p.y;
      goal = Math.min(goal, Math.sqrt(p.bend ** 2 + 2 * how.brake * 0.6 * Math.max(0, d - reach)));
    }
    // Aim a little aside to let the player through, but not into a wall or the green.
    let { x: tx, y: ty } = m.rail[0];
    if (Math.abs(m.dodge) > 0.05) { const x = m.x + cos * 0.8 + sin * m.dodge, y = m.y + sin * 0.8 - cos * m.dodge; if (this.on(HARD, x, y) && (kind !== "foot" || !this.driven(x, y) || this.driven(m.x, m.y)) && this.map.walls.distance(x, y, 0.5) > 0.4) { tx = x + cos * 0.8; ty = y + sin * 0.8; } }
    const way = Math.atan2(ty - m.y, tx - m.x), off = Math.atan2(Math.sin(way - m.heading), Math.cos(way - m.heading));
    if (Math.abs(off) > 0.6) goal = Math.min(goal, Math.max(kind === "foot" ? 0.35 : 1.1, goal * Math.cos(off)));
    if (m.swerve && (kind === "car" || kind === "bus")) {
      const passed = (me.x - m.x) * cos + (me.y - m.y) * sin < -2.5; if (passed || Math.hypot(me.x - m.x, me.y - m.y) > 16) m.swerve = 0;
      else { tx = m.x + cos * 5 - sin * m.swerve; ty = m.y + sin * 5 + cos * m.swerve; }
    }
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

  /** Where the player ends up when a car or a bicycle has no way round: a step aside. */
  push(me: { x: number; y: number; z: number }) {
    for (const [list, long, wide] of [[this.movers.car, 2.5, 1.25], [this.movers.bus, 6, 1.6], [this.movers.bike, 0.9, 0.5]] as [Mover[], number, number][]) for (const m of list) {
      if (m.x > 1e8 || Number.isNaN(m.heading) || Math.abs(m.z - me.z) > 2 || m.now < 0.2) continue;
      const cx = Math.cos(m.heading), cy = Math.sin(m.heading), dx = me.x - m.x, dy = me.y - m.y, f = dx * cx + dy * cy, a = -dx * cy + dy * cx;
      if (Math.abs(f) > long || Math.abs(a) > wide) continue;
      const by = (a >= 0 ? 1 : -1) * Math.min(0.12, wide - Math.abs(a));
      me.x -= cy * by; me.y += cx * by;
    }
  }
  /** The nearest pavement or path beside a place in the road, or the place itself. */
  aside(x: number, y: number): { x: number; y: number } {
    if (!this.driven(x, y) && !this.on(["cycleway"], x, y)) return { x, y };
    for (let r = 1; r <= 14; r += 0.5) for (let k = 0; k < 24; k++) {
      const a = (k * Math.PI) / 12, p = { x: x + Math.cos(a) * r, y: y + Math.sin(a) * r }, far = { x: x + Math.cos(a) * (r + 0.7), y: y + Math.sin(a) * (r + 0.7) };
      if (this.on(WALK, p.x, p.y) && !this.driven(p.x, p.y) && this.on(WALK, far.x, far.y) && this.map.walls.distance(p.x, p.y, 0.8) > 0.7 && this.map.walls.clear([x, y], [p.x, p.y])) return p;
    }
    return { x, y };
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
