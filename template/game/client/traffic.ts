import * as THREE from "three";
import type { Surface } from "../shared/surface.ts";
import { Network } from "../shared/roads.ts";
import { BUS, CARS, COAT_COLORS, PEOPLE, pickCar, vehicleMaterials } from "./vehicles.ts";
import { surroundings } from "./reflection.ts";
import { points, type World } from "./world.ts";
import type { Mode } from "./scene.ts";

type Kind = "car" | "bus" | "bike" | "foot";
interface Mover { from: number; to: number; done: number; speed: number; now: number; x: number; y: number; z: number; heading: number; tint: THREE.Color; pace: number; phase: number; /** Which car it is. */ model: number }

/** How many to keep around the player: [day at 10:00, night at 22:00]. */
const COUNT: Record<Kind, [number, number]> = { car: [22, 12], bus: [2, 1], bike: [16, 6], foot: [26, 10] };
/** Offset to the right of the middle of the way, in metres. */
const SIDE: Record<Kind, number> = { car: 1.7, bus: 0, bike: 0.7, foot: 0.4 };
const NEAR = 60, FAR = 190, GONE = 230;

export class Traffic {
  private movers: Record<Kind, Mover[]> = { car: [], bus: [], bike: [], foot: [] };
  private nets: Record<Kind, Network> = { car: new Network(), bus: new Network(), bike: new Network(), foot: new Network() };
  private meshes: { kind: Kind; part: string; model: number; mesh: THREE.InstancedMesh }[] = [];
  private refill = 0;
  private readonly slot: 0 | 1;

  constructor(scene: THREE.Scene, world: World, private surface: Surface, mode: Mode) {
    this.slot = mode === "night" ? 1 : 0;
    for (const [kind, oneway, speed, flat] of world.ways) this.nets[kind as Kind]?.add(points(flat), Boolean(oneway), speed);
    const m = vehicleMaterials(mode === "night", surroundings(mode === "night"));
    const add = (kind: Kind, part: string, geo: THREE.BufferGeometry, mat: THREE.Material, per = 1, model = -1) => {
      const mesh = new THREE.InstancedMesh(geo, mat, COUNT[kind][this.slot] * per);
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      this.meshes.push({ kind, part, model, mesh });
    };
    CARS.forEach((c, i) => { add("car", "paint", c.whole, m.body, 1, i); add("car", "front", c.front, m.front, 1, i); add("car", "rear", c.rear, m.rear, 1, i); });
    add("bus", "paint", BUS.whole, m.body); add("bus", "front", BUS.front, m.front); add("bus", "rear", BUS.rear, m.rear);
    for (const kind of ["bike", "foot"] as const) { add(kind, "coat", PEOPLE.coat, m.paint); add(kind, "head", PEOPLE.head, m.skin); add(kind, "leg", PEOPLE.leg, m.trousers, 2); }
    add("bike", "bike", PEOPLE.bike, m.dark);
  }

  private spawn(kind: Kind, x: number, y: number, first: boolean) {
    const spots = this.nets[kind].near(x, y, first ? 12 : NEAR, FAR);
    if (!spots.length) return;
    const s = spots[Math.floor(Math.random() * spots.length)], pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)], model = pickCar(Math.random());
    this.movers[kind].push({ from: s.from, to: s.to, done: 0, now: 0, x: 0, y: 0, z: 0, heading: NaN, phase: Math.random() * 6, pace: 0.85 + Math.random() * 0.3,
      speed: this.top(kind, s.speed), tint: kind === "bus" ? new THREE.Color("#c8102e") : pick(kind === "car" ? CARS[model].colors : COAT_COLORS), model });
  }

  private top(kind: Kind, limit: number) { return kind === "foot" ? 1.35 : kind === "bike" ? 4.8 : (Math.min(limit, 50) / 3.6) * 0.8; }

  update(dt: number, me: { x: number; y: number; z: number }) {
    const first = this.refill === 0;
    if ((this.refill -= dt) <= 0) {
      this.refill = 0.5;
      for (const kind of Object.keys(this.movers) as Kind[]) {
        this.movers[kind] = this.movers[kind].filter((m) => Number.isNaN(m.heading) || Math.hypot(m.x - me.x, m.y - me.y) < GONE);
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
    let goal = m.speed * m.pace;
    if (!Number.isNaN(m.heading)) {
      const cx = Math.cos(m.heading), cy = Math.sin(m.heading), reach = kind === "foot" ? 1.2 : 4 + m.now * 0.9, wide = kind === "foot" ? 0.6 : 1.5;
      const ahead = (o: { x: number; y: number; z: number }, extra: number) => {
        const dx = o.x - m.x, dy = o.y - m.y, f = dx * cx + dy * cy;
        return f > 0.3 && f < reach + extra && Math.abs(-dx * cy + dy * cx) < wide && Math.abs(o.z - m.z) < 2;
      };
      if (ahead(me, kind === "bus" ? 5 : kind === "car" ? 2 : 0)) goal = 0;
      else if (kind === "car" || kind === "bus") for (const o of heavy) if (o !== m && ahead(o, 4) && Math.cos(o.heading - m.heading) > 0.3) { goal = Math.min(goal, o.now * 0.8); break; }
    }
    m.now += Math.max(-7 * dt, Math.min(2.5 * dt, goal - m.now));
    m.done += m.now * dt;
    while (m.done > len) {
      const go = net.next(m.from, m.to, Math.random());
      if (!go) { m.heading = 0; m.x = 1e9; return; } // end of the road: replaced at the next refill
      m.done -= len;
      m.from = m.to; m.to = go.to; m.speed = this.top(kind, go.speed);
      a = net.nodes[m.from]; b = net.nodes[m.to]; len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 0.01;
    }
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, x = a[0] + ux * m.done + uy * SIDE[kind], y = a[1] + uy * m.done - ux * SIDE[kind];
    const way = Math.atan2(uy, ux);
    if (Number.isNaN(m.heading)) { m.heading = way; m.x = x; m.y = y; m.z = this.surface.height(x, y, 10) ?? 0; return; }
    // Ease into bends instead of snapping round corners.
    const ease = 1 - Math.exp(-dt * 6);
    m.heading += Math.atan2(Math.sin(way - m.heading), Math.cos(way - m.heading)) * ease;
    m.x += (x - m.x) * Math.min(1, ease * 2);
    m.y += (y - m.y) * Math.min(1, ease * 2);
    m.z = this.surface.height(m.x, m.y, m.z) ?? m.z;
    m.phase += m.now * dt * (kind === "bike" ? 1.6 : 4.4);
  }

  private draw() {
    const mat = new THREE.Matrix4(), q = new THREE.Quaternion(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1);
    for (const { kind, part, model, mesh } of this.meshes) {
      let i = 0;
      for (const m of this.movers[kind]) {
        if (m.x > 1e8 || Number.isNaN(m.heading) || (model >= 0 && m.model !== model)) continue;
        q.setFromAxisAngle(up, m.heading);
        const lift = kind === "bike" && part !== "bike" ? 0.12 : 0;
        for (const leg of part === "leg" ? [1, -1] : [0]) {
          const pos = new THREE.Vector3(m.x, m.z + lift, -m.y);
          const r = q.clone();
          if (leg) {
            pos.add(new THREE.Vector3(kind === "bike" ? -0.05 : 0, 0.84, leg * 0.1).applyQuaternion(q));
            r.multiply(turn.setFromAxisAngle(side, Math.sin(m.phase) * leg * (kind === "bike" ? 0.35 : 0.5) * Math.min(1, m.now) + (kind === "bike" ? 0.45 : 0)));
          }
          mesh.setMatrixAt(i, mat.compose(pos, r, one));
          if (part === "paint" || part === "coat") mesh.setColorAt(i, m.tint);
          i++;
        }
      }
      mesh.count = i;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}
