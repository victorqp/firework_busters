import * as THREE from "three";
import type { GameMap } from "../shared/sim.ts";
import { insideRing } from "../shared/places.ts";
import { Network } from "../shared/roads.ts";
import { BUS, CARS, COAT_COLORS, DOG_COLORS, PEOPLE, SPORT_COLORS, pickCar, vehicleMaterials } from "./vehicles.ts";
import { surroundings } from "./reflection.ts";
import { points, type World } from "./world.ts";
import type { Mode } from "./scene.ts";

type Kind = "car" | "bus" | "bike" | "foot";
/** Kinds of people on foot. Runners and vests are there to be mistaken for players. */
type Look = "walk" | "run" | "dog" | "vest";
const LOOKS: [Look, number][] = [["run", 0.13], ["dog", 0.2], ["vest", 0.1], ["walk", 1]];
interface Mover { from: number; to: number; done: number; speed: number; now: number; x: number; y: number; z: number; heading: number; tint: THREE.Color; pace: number; phase: number; side: number; /** Own place across the pavement, and how far to step aside for the player. */ drift: number; dodge: number; /** Which car it is. */ model: number; look: Look; dog: THREE.Color }

/**
 * How many to keep around the player: [day at 10:00, night at 22:00]. On New Year's Eve many people walk
 * from party to party, and without a crowd nobody could blend in.
 */
const COUNT: Record<Kind, [number, number]> = { car: [22, 12], bus: [2, 1], bike: [16, 9], foot: [44, 40] };
/** Offset to the right of the middle of the way, in metres. */
const SIDE: Record<Kind, number> = { car: 1.7, bus: 0, bike: 0.7, foot: 0.4 };
/** New ones appear between these distances and disappear beyond the last. People on foot stay closer, or they are lost in the distance. */
const RANGE: Record<Kind, [near: number, far: number, gone: number]> = { car: [60, 190, 230], bus: [60, 190, 230], bike: [50, 150, 190], foot: [32, 95, 125] };
/** Try to have at least this many people on foot in plain sight. */
const SHOWN = 11;
/** Marks streets in the walking network, where people keep to the pavement. */
const STREET = 1;

export class Traffic {
  private movers: Record<Kind, Mover[]> = { car: [], bus: [], bike: [], foot: [] };
  private nets: Record<Kind, Network> = { car: new Network(), bus: new Network(), bike: new Network(), foot: new Network() };
  private meshes: { kind: Kind; part: string; model: number; looks: Look[] | null; mesh: THREE.InstancedMesh }[] = [];
  private refill = 0;
  private readonly slot: 0 | 1;

  constructor(scene: THREE.Scene, private world: World, private map: GameMap, mode: Mode) {
    this.slot = mode === "night" ? 1 : 0;
    for (const [kind, oneway, speed, flat] of world.ways) {
      this.nets[kind as Kind]?.add(points(flat), Boolean(oneway), kind === "foot" ? 0 : speed);
      // Pavements along streets are not ways of their own in the data.
      if (kind === "car" && speed <= 50) this.nets.foot.add(points(flat), false, STREET);
    }
    const m = vehicleMaterials(mode === "night", surroundings(mode === "night"));
    const add = (kind: Kind, part: string, geo: THREE.BufferGeometry, mat: THREE.Material, per = 1, model = -1, looks: Look[] | null = null) => {
      const mesh = new THREE.InstancedMesh(geo, mat, COUNT[kind][this.slot] * per);
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      this.meshes.push({ kind, part, model, looks, mesh });
    };
    CARS.forEach((c, i) => { add("car", "paint", c.whole, m.body, 1, i); add("car", "front", c.front, m.front, 1, i); add("car", "rear", c.rear, m.rear, 1, i); });
    add("bus", "paint", BUS.whole, m.body); add("bus", "front", BUS.front, m.front); add("bus", "rear", BUS.rear, m.rear);
    for (const kind of ["bike", "foot"] as const) { add(kind, "coat", PEOPLE.coat, m.coat); add(kind, "head", PEOPLE.head, m.skin); add(kind, "leg", PEOPLE.leg, m.trousers, 2); }
    add("bike", "bike", PEOPLE.bike, m.dark);
    add("foot", "vest", PEOPLE.vest, m.vest, 1, -1, ["vest"]);
    add("foot", "bands", PEOPLE.bands, m.bands, 1, -1, ["vest", "run"]);
    add("foot", "torch", PEOPLE.torch, m.torch, 1, -1, ["run"]);
    add("foot", "dog", PEOPLE.dog, m.coat, 1, -1, ["dog"]);
    add("foot", "lead", PEOPLE.lead, m.dark, 1, -1, ["dog"]);
    add("foot", "collar", PEOPLE.collar, m.collar, 1, -1, ["dog"]);
  }

  private spawn(kind: Kind, x: number, y: number, first: boolean) {
    const spots = this.nets[kind].near(x, y, first ? 6 : RANGE[kind][0], RANGE[kind][1]);
    if (!spots.length) return;
    let s = spots[Math.floor(Math.random() * spots.length)];
    if (kind === "foot" && !first) {
      // Keep the streets in view alive: when few people can be seen, let the next ones come from the far end.
      const sight = (p: [number, number]) => this.map.walls.clear([x, y], p), shown = this.movers.foot.filter((m) => m.x < 1e8 && !Number.isNaN(m.heading) && sight([m.x, m.y])).length;
      if (shown < SHOWN) for (let i = 0; i < 14; i++) {
        const t = spots[Math.floor(Math.random() * spots.length)], at = this.nets.foot.nodes[t.from];
        const to = this.nets.foot.nodes[t.to], d = Math.hypot(at[0] - x, at[1] - y);
        // Coming this way, so that they pass by instead of walking off.
        if (d > 45 && Math.hypot(to[0] - x, to[1] - y) < d && sight(at)) { s = t; break; }
      }
    }
    const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)], model = pickCar(Math.random());
    let look: Look = "walk";
    if (kind === "foot") { let r = Math.random(); for (const [l, share] of LOOKS) if ((r -= share) <= 0) { look = l; break; } }
    this.movers[kind].push({ from: s.from, to: s.to, done: 0, now: 0, x: 0, y: 0, z: 0, heading: NaN, phase: Math.random() * 6, pace: 0.85 + Math.random() * 0.3,
      speed: this.top(kind, s.speed), side: this.side(kind, s.from, s.to, s.speed), drift: kind === "foot" ? (Math.random() - 0.5) * 1.1 : 0, dodge: 0, tint: kind === "bus" ? new THREE.Color("#c8102e") : pick(kind === "car" ? CARS[model].colors : look === "run" ? SPORT_COLORS : COAT_COLORS), model, look, dog: pick(DOG_COLORS) });
  }

  /** How far to the right of the way to keep. In a street that is wherever the pavement really is. */
  private side(kind: Kind, from: number, to: number, mark: number): number {
    if (kind !== "foot" || mark !== STREET) return SIDE[kind];
    const key = `${from},${to}`, known = this.pavement.get(key);
    if (known !== undefined) return known;
    const [ax, ay] = this.nets.foot.nodes[from], [bx, by] = this.nets.foot.nodes[to], len = Math.hypot(bx - ax, by - ay) || 1, rx = (by - ay) / len, ry = -(bx - ax) / len;
    let side = 2.4;
    for (let d = 2.5; d <= 10; d += 0.5) {
      const x = (ax + bx) / 2 + rx * d, y = (ay + by) / 2 + ry * d;
      if (this.onPavement(x, y)) { side = d + (this.map.walls.distance(x + rx * 0.4, y + ry * 0.4, 1) > 0.7 ? 0.4 : 0); break; }
    }
    this.pavement.set(key, side);
    return side;
  }
  private readonly pavement = new Map<string, number>();
  private onPavement(x: number, y: number) {
    const s = this.world.chunkSize, key = `${Math.floor(x / s)},${Math.floor(y / s)}`;
    if (!this.paved.has(key)) this.paved.set(key, (this.world.chunks[key]?.ground.footway ?? []).map((rings) => rings.map((r) => points(r))));
    return this.paved.get(key)!.some((rings) => insideRing([x, y], rings[0]) && !rings.slice(1).some((h) => insideRing([x, y], h)));
  }
  private readonly paved = new Map<string, [number, number][][][]>();

  private top(kind: Kind, limit: number) { return kind === "foot" ? 1.35 : kind === "bike" ? 4.8 : (Math.min(limit, 50) / 3.6) * 0.8; }

  update(dt: number, me: { x: number; y: number; z: number }) {
    const first = this.refill === 0;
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
    const heavy = [...this.movers.car, ...this.movers.bus];
    for (const kind of Object.keys(this.movers) as Kind[]) for (const m of this.movers[kind]) this.step(kind, m, dt, me, heavy);
    this.draw();
  }

  private step(kind: Kind, m: Mover, dt: number, me: { x: number; y: number; z: number }, heavy: Mover[]) {
    const net = this.nets[kind];
    let a = net.nodes[m.from], b = net.nodes[m.to], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 0.01;
    // Slow down for whoever is right ahead: the player for everybody, other vehicles for cars.
    let goal = m.speed * m.pace * (m.look === "run" ? 2.2 : 1);
    if (!Number.isNaN(m.heading)) {
      const cx = Math.cos(m.heading), cy = Math.sin(m.heading), reach = kind === "foot" ? 1.2 : 4 + m.now * 0.9, wide = kind === "foot" ? 0.6 : 1.5;
      const ahead = (o: { x: number; y: number; z: number }, extra: number) => {
        const dx = o.x - m.x, dy = o.y - m.y, f = dx * cx + dy * cy;
        return f > 0.3 && f < reach + extra && Math.abs(-dx * cy + dy * cx) < wide && Math.abs(o.z - m.z) < 2;
      };
      if (kind === "foot") {
        // People walk around somebody who stands in their way.
        const near = Math.hypot(me.x - m.x, me.y - m.y) < 3.2 && (me.x - m.x) * cx + (me.y - m.y) * cy > -0.4, left = -(me.x - m.x) * cy + (me.y - m.y) * cx > 0;
        m.dodge += ((near && Math.abs(me.z - m.z) < 2 ? (left ? 1.1 : -1.1) : 0) - m.dodge) * Math.min(1, dt * 3);
      } else if (ahead(me, kind === "bus" ? 5 : kind === "car" ? 2 : 0)) goal = 0;
      else if (kind === "car" || kind === "bus") for (const o of heavy) if (o !== m && ahead(o, 4) && Math.cos(o.heading - m.heading) > 0.3) { goal = Math.min(goal, o.now * 0.8); break; }
    }
    m.now += Math.max(-7 * dt, Math.min(2.5 * dt, goal - m.now));
    m.done += m.now * dt;
    while (m.done > len) {
      const go = net.next(m.from, m.to, Math.random());
      if (!go) { m.heading = 0; m.x = 1e9; return; } // end of the road: replaced at the next refill
      m.done -= len;
      m.from = m.to; m.to = go.to; m.speed = this.top(kind, go.speed);
      m.side = this.side(kind, m.from, m.to, go.speed);
      a = net.nodes[m.from]; b = net.nodes[m.to]; len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 0.01;
    }
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, x = a[0] + ux * m.done + uy * (m.side + m.drift + m.dodge), y = a[1] + uy * m.done - ux * (m.side + m.drift + m.dodge);
    const way = Math.atan2(uy, ux);
    if (Number.isNaN(m.heading)) { m.heading = way; m.x = x; m.y = y; m.z = this.map.surface.height(x, y, 10) ?? 0; return; }
    // Ease into bends instead of snapping round corners.
    const ease = 1 - Math.exp(-dt * 6);
    m.heading += Math.atan2(Math.sin(way - m.heading), Math.cos(way - m.heading)) * ease;
    m.x += (x - m.x) * Math.min(1, ease * 2);
    m.y += (y - m.y) * Math.min(1, ease * 2);
    m.z = this.map.surface.height(m.x, m.y, m.z) ?? m.z;
    m.phase += m.now * dt * (kind === "bike" ? 1.6 : m.look === "run" ? 2.9 : 4.4);
  }

  private draw() {
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1);
    for (const { kind, part, model, looks, mesh } of this.meshes) {
      let i = 0;
      for (const m of this.movers[kind]) {
        if (m.x > 1e8 || Number.isNaN(m.heading) || (model >= 0 && m.model !== model) || (looks && !looks.includes(m.look))) continue;
        q.setFromAxisAngle(up, m.heading);
        const lift = kind === "bike" && part !== "bike" ? 0.12 : 0;
        for (const leg of part === "leg" ? [1, -1] : [0]) {
          const pos = new THREE.Vector3(m.x, m.z + lift, -m.y);
          const r = q.clone();
          if (leg) {
            pos.add(new THREE.Vector3(kind === "bike" ? -0.05 : 0, 0.84, leg * 0.1).applyQuaternion(q));
            r.multiply(turn.setFromAxisAngle(side, Math.sin(m.phase) * leg * (kind === "bike" ? 0.35 : m.look === "run" ? 0.85 : 0.5) * Math.min(1, m.now) + (kind === "bike" ? 0.45 : 0)));
          }
          mesh.setMatrixAt(i, mat.compose(pos, r, one));
          if (part === "paint" || part === "coat") mesh.setColorAt(i, m.tint); else if (part === "dog") mesh.setColorAt(i, m.dog);
          i++;
        }
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}
