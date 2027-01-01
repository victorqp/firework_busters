import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Network } from "../shared/roads.ts";
import type { GameMap } from "../shared/sim.ts";
import { points, type World } from "./world.ts";

/** Colours of the companies: below the windows, the stripe, above the windows. */
const LIVERY: Record<string, [string, string, string]> = { amsterdam: ["#f2f3f3", "#0b5fae", "#f2f3f3"], "the-hague": ["#c8202c", "#f3efe6", "#f3efe6"], delft: ["#c8202c", "#f3efe6", "#f3efe6"], other: ["#f4f4f2", "#f2c617", "#f4f4f2"] };
const PART = 9.4, PARTS = 3, STEP = 0.5, WAIT = 9, NEAR = 60, FAR = 230, GONE = 280;

function dye(g: THREE.BufferGeometry, color: string) {
  const p = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = p.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  p.setAttribute("color", new THREE.BufferAttribute(a, 3));
  p.deleteAttribute("uv");
  return p;
}
const box = (l: number, h: number, w: number, x: number, y: number, z: number, color: string) => dye(new THREE.BoxGeometry(l, h, w).translate(x, y + h / 2, z), color);

/** One part of an articulated tram, pointing along +x with its middle at the origin. */
function section([low, stripe, high]: [string, string, string], end: -1 | 0 | 1) {
  const l = PART - 0.5, w = 2.4, g = [box(l, 0.72, w, 0, 0.28, 0, low), box(l, 0.16, w + 0.01, 0, 1.0, 0, stripe), box(l - 0.04, 1.4, w - 0.05, 0, 1.16, 0, "#1a2128"), box(l, 0.42, w, 0, 2.56, 0, high), box(l - 0.6, 0.28, w - 0.5, 0, 2.98, 0, "#7d8286"),
    box(0.7, 2.5, w - 0.35, -PART / 2 + 0.05, 0.4, 0, "#22262a"), box(1.9, 0.3, w - 0.5, -2.4, 0.05, 0, "#15181b"), box(1.9, 0.3, w - 0.5, 2.4, 0.05, 0, "#15181b")];
  // Pillars and doors.
  for (const x of [-3.9, -1.3, 1.3, 3.9]) g.push(box(0.14, 1.4, w - 0.01, x, 1.16, 0, high));
  for (const s of [1, -1]) g.push(box(1.25, 2.0, 0.02, 0, 0.42, s * (w / 2 + 0.005), "#2a3138"), box(0.05, 2.0, 0.03, 0, 0.42, s * (w / 2 + 0.008), stripe));
  if (end) g.push(box(0.35, 1.5, w - 0.2, end * (l / 2 + 0.1), 1.05, 0, "#12171c"), box(0.3, 0.75, w - 0.12, end * (l / 2 + 0.12), 0.3, 0, low), box(0.28, 0.4, w - 0.2, end * (l / 2 + 0.1), 2.55, 0, high));
  if (!end) for (const s of [1, -1]) { const arm = new THREE.CylinderGeometry(0.03, 0.03, 1.5, 5).rotateZ(s * 0.9).translate(s * -0.05, 3.7 + (s > 0 ? 0 : 0.5), 0); g.push(dye(arm, "#3a3f44")); }
  return mergeGeometries(g)!;
}

interface Tram { from: number; to: number; done: number; now: number; wait: number; last: number; way: [number, number][]; bodies: { x: number; y: number; z: number; heading: number; now: number }[] }

/** Trams run on their own rails, bend in the corners and call at the stops. */
export class Trams {
  private readonly net = new Network();
  private readonly stops: [number, number][] = [];
  private trams: Tram[] = [];
  private refill = 0;
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly lamps: [THREE.InstancedMesh, THREE.InstancedMesh] | null = null;
  readonly any: boolean;

  constructor(scene: THREE.Scene, world: World, private map: GameMap, night: boolean, private most = 3) {
    for (const [kind, oneway, speed, flat] of world.ways) if (kind === "tram") this.net.add(points(flat), Boolean(oneway), speed);
    this.net.closeStubs(400);
    this.any = this.net.nodes.length > 0;
    if (!this.any) return;
    for (const c of Object.values(world.chunks)) for (const [x, y] of c.props.tramstop ?? []) this.stops.push([x / 100, y / 100]);
    const look = LIVERY[world.id] ?? LIVERY.other, mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => { const mesh = new THREE.InstancedMesh(g, m, most); mesh.frustumCulled = false; mesh.count = 0; scene.add(mesh); return mesh; };
    for (const end of [1, 0, -1] as const) this.meshes.push(add(section(look, end), mat));
    const lamp = (x: number, y: number) => mergeGeometries([0.8, -0.8].map((z) => new THREE.BoxGeometry(0.06, 0.16, 0.34).translate(x, y, z)))!;
    this.lamps = [add(lamp(PART / 2 + 0.06, 0.78), new THREE.MeshBasicMaterial({ color: night ? "#fff6df" : "#e8ecee" })), add(lamp(-PART / 2 - 0.06, 0.78), new THREE.MeshBasicMaterial({ color: night ? "#ff2a22" : "#8a1c1c" }))];
    // Light from inside falls through the windows.
    if (night) { this.glow = new THREE.InstancedMesh(new THREE.BoxGeometry(PART - 0.9, 1.05, 2.37).translate(0, 1.85, 0), new THREE.MeshBasicMaterial({ color: "#8a6f45" }), most * PARTS); this.glow.frustumCulled = false; this.glow.count = 0; scene.add(this.glow); }
  }
  private glow: THREE.InstancedMesh | null = null;

  /** What other traffic has to stay behind. */
  bodies() { return this.trams.flatMap((t) => t.bodies); }

  private spawn(x: number, y: number) {
    const spots = this.net.near(x, y, NEAR, FAR);
    if (!spots.length) return;
    const s = spots[Math.floor(Math.random() * spots.length)], t: Tram = { from: s.from, to: s.to, done: 0, now: 6, wait: 0, last: -1, way: [], bodies: [] };
    if (this.trams.some((o) => o.bodies.some((b) => Math.hypot(b.x - this.net.nodes[s.from][0], b.y - this.net.nodes[s.from][1]) < 45))) return;
    // It comes with its whole length on the rails already.
    for (let i = 0; i < (PART * PARTS + 2) / STEP; i++) if (!this.roll(t, STEP)) return;
    this.place(t);
    if (t.bodies.some((b) => Math.hypot(b.x - x, b.y - y) < NEAR * 0.7)) return;
    this.trams.push(t);
  }

  /** Move the front along the rails; false at the end of the line. */
  private roll(t: Tram, far: number): boolean {
    for (let left = far; left > 1e-6;) {
      const a = this.net.nodes[t.from], b = this.net.nodes[t.to], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 0.01, go = Math.min(left, len - t.done, STEP);
      t.done += go; left -= go;
      const x = a[0] + ((b[0] - a[0]) * t.done) / len, y = a[1] + ((b[1] - a[1]) * t.done) / len, p = t.way.at(-1);
      if (!p || Math.hypot(x - p[0], y - p[1]) > STEP * 0.9) t.way.push([x, y]); 
      if (t.done >= len - 1e-6) { const n = this.net.next(t.from, t.to, Math.random()); if (!n || n.to === t.from) return false; t.from = t.to; t.to = n.to; t.done = 0; }
    }
    while (t.way.length > (PART * PARTS + 4) / STEP) t.way.shift();
    return true;
  }

  private place(t: Tram) {
    const a = this.net.nodes[t.from], b = this.net.nodes[t.to], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 0.01, front: [number, number] = [a[0] + ((b[0] - a[0]) * t.done) / len, a[1] + ((b[1] - a[1]) * t.done) / len];
    // Points at the joints, measured back along the way it came.
    const at: [number, number][] = [front]; let want = PART, gone = 0, p = front;
    for (let i = t.way.length - 1; i >= 0 && at.length <= PARTS; i--) {
      const q = t.way[i], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      while (gone + d >= want && at.length <= PARTS && d > 0) { const k = (want - gone) / d; at.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); want += PART; }
      gone += d; p = q;
    }
    t.bodies = at.slice(1).map((q, i) => { const r = at[i], x = (q[0] + r[0]) / 2, y = (q[1] + r[1]) / 2; return { x, y, z: this.map.surface.height(x, y, t.bodies[i]?.z ?? 10) ?? 0, heading: Math.atan2(r[1] - q[1], r[0] - q[0]), now: t.now }; });
  }

  update(dt: number, me: { x: number; y: number; z: number }, others: { x: number; y: number }[]) {
    if (!this.any) return;
    if ((this.refill -= dt) <= 0) {
      this.refill = 1;
      this.trams = this.trams.filter((t) => t.bodies.some((b) => Math.hypot(b.x - me.x, b.y - me.y) < GONE));
      if (this.trams.length < this.most) this.spawn(me.x, me.y);
    }
    this.trams = this.trams.filter((t) => {
      const b = t.bodies[0]; if (!b) return false;
      const cos = Math.cos(b.heading), sin = Math.sin(b.heading), nose = { x: b.x + (cos * PART) / 2, y: b.y + (sin * PART) / 2 };
      const ahead = (o: { x: number; y: number }, reach: number) => { const f = (o.x - nose.x) * cos + (o.y - nose.y) * sin; return f > -0.5 && f < reach && Math.abs(-(o.x - nose.x) * sin + (o.y - nose.y) * cos) < 1.7; };
      const brake = 3 + (t.now * t.now) / 2.2;
      let goal = 9;
      // Slower in a bend.
      const bent = t.bodies.length > 1 ? Math.abs(Math.atan2(Math.sin(b.heading - t.bodies[1].heading), Math.cos(b.heading - t.bodies[1].heading))) : 0;
      if (bent > 0.12) goal = 4;
      if (ahead(me, brake + 2) || others.some((o) => ahead(o, brake)) || this.trams.some((o) => o !== t && o.bodies.some((q) => ahead(q, brake + 8)))) goal = 0;
      if (t.wait > 0) { t.wait -= dt; goal = 0; }
      else for (let i = 0; i < this.stops.length; i++) if (i !== t.last && ahead({ x: this.stops[i][0], y: this.stops[i][1] }, brake)) { goal = Math.min(goal, 0.8); if (Math.hypot(this.stops[i][0] - nose.x, this.stops[i][1] - nose.y) < 2.2) { t.wait = WAIT; t.last = i; } }
      t.now += Math.max(-2.4 * dt, Math.min(1.1 * dt, goal - t.now)); t.now = Math.max(0, t.now);
      if (!this.roll(t, t.now * dt)) return false;
      this.place(t);
      return true;
    });
    this.draw();
  }

  private draw() {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), n = [0, 0, 0]; let g = 0;
    for (const t of this.trams) t.bodies.forEach((b, i) => {
      m.compose(new THREE.Vector3(b.x, b.z, -b.y), q.setFromAxisAngle(up, b.heading), one);
      const k = i === 0 ? 0 : i === t.bodies.length - 1 ? 2 : 1;
      this.meshes[k].setMatrixAt(n[k]++, m);
      if (k === 0) this.lamps![0].setMatrixAt(n[0] - 1, m); if (k === 2) this.lamps![1].setMatrixAt(n[2] - 1, m);
      this.glow?.setMatrixAt(g++, m);
    });
    [this.meshes[0], this.meshes[1], this.meshes[2], ...this.lamps!].forEach((mesh, i) => { mesh.count = [n[0], n[1], n[2], n[0], n[2]][i]; mesh.instanceMatrix.needsUpdate = true; });
    if (this.glow) { this.glow.count = g; this.glow.instanceMatrix.needsUpdate = true; }
  }
}
