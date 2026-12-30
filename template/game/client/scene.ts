import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Mirror, mirrorHouse, printedConcrete, ringBridge } from "./landmarks.ts";
import { decorMaterials, lampStar, squareTree } from "./decor.ts";
import { NamePlates, numberTexture } from "./lettering.ts";
import { HouseParts, MATERIALS, house } from "./houses.ts";
import { surroundings } from "./reflection.ts";
import { sky } from "./sky.ts";
import { Mesher, triangulate } from "./mesher.ts";
import { lightPool, paving, rand, wallTexture } from "./textures.ts";
import { CARS, pickCar, vehicleMaterials } from "./vehicles.ts";
import { insideRing } from "../shared/places.ts";
import { points, type World } from "./world.ts";

export type Mode = "day" | "night";

const GROUND: Record<string, [string, "brick" | "slab" | "noise"]> = {
  grass: ["#6f8a4a", "noise"], woods: ["#5d5a3a", "noise"], yard: ["#97907f", "slab"], sand: ["#cdb98c", "noise"],
  water: ["#3d5563", "noise"], paving: ["#a39d94", "slab"], asphalt: ["#6a6a6c", "noise"], brickroad: ["#96756a", "brick"],
  parking: ["#7c706c", "brick"], footway: ["#b3aca2", "slab"], cycleway: ["#a4584c", "noise"], busway: ["#7b7674", "noise"],
};
const EVERGREEN = new Set(["Pinus", "Picea", "Abies", "Ilex", "Taxus", "Cedrus", "Pseudotsuga"]);

/** Walls that block walking, in a hash grid. */
export class Obstacles {
  /** Paths that must stay open: walls and fences get a gap where one passes through. */
  constructor(private paths: [number, number][][] = []) {
    for (const line of paths) for (let i = 0; i + 1 < line.length; i++) {
      const [[ax, ay], [bx, by]] = [line[i], line[i + 1]];
      this.spread(this.open, [ax, ay, bx, by]);
    }
  }
  private open = new Map<string, [number, number, number, number][]>();

  /** Whether a path that must stay open passes within r metres. */
  nearPath(x: number, y: number, r: number) {
    for (const [ax, ay, bx, by] of this.open.get(`${Math.floor(x / 10)},${Math.floor(y / 10)}`) ?? []) {
      const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) < r) return true;
    }
    return false;
  }

  /** Add a wall, leaving 3 m free around every path that crosses it. */
  addOpen(ax: number, ay: number, bx: number, by: number) {
    const len = Math.hypot(bx - ax, by - ay), cuts: number[] = [], seen = new Set<unknown>();
    if (!len) return;
    for (let i = Math.floor(Math.min(ax, bx) / 10); i <= Math.floor(Math.max(ax, bx) / 10); i++)
      for (let j = Math.floor(Math.min(ay, by) / 10); j <= Math.floor(Math.max(ay, by) / 10); j++)
        for (const s of this.open.get(`${i},${j}`) ?? []) {
          if (seen.has(s)) continue;
          seen.add(s);
          const ex = s[2] - s[0], ey = s[3] - s[1], den = (bx - ax) * ey - (by - ay) * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((s[0] - ax) * ey - (s[1] - ay) * ex) / den, u = ((s[0] - ax) * (by - ay) - (s[1] - ay) * (bx - ax)) / den;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1) cuts.push(t * len);
        }
    let from = 0;
    for (const c of [...cuts.sort((p, q) => p - q), len + 1.5]) {
      const to = Math.min(len, c - 1.5);
      if (to > from) this.add(ax + ((bx - ax) * from) / len, ay + ((by - ay) * from) / len, ax + ((bx - ax) * to) / len, ay + ((by - ay) * to) / len);
      from = Math.max(from, c + 1.5);
    }
  }

  private cells = new Map<string, [number, number, number, number][]>();
  add(ax: number, ay: number, bx: number, by: number) { this.spread(this.cells, [ax, ay, bx, by]); }

  private spread(cells: Map<string, [number, number, number, number][]>, s: [number, number, number, number]) {
    const [ax, ay, bx, by] = s;
    for (let i = Math.floor(Math.min(ax, bx) / 10); i <= Math.floor(Math.max(ax, bx) / 10); i++)
      for (let j = Math.floor(Math.min(ay, by) / 10); j <= Math.floor(Math.max(ay, by) / 10); j++) {
        const k = `${i},${j}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k)!.push(s);
      }
  }
  /** Push a circle out of all nearby walls. */
  resolve(p: { x: number; y: number }, r: number) {
    for (let pass = 0; pass < 3; pass++)
      for (let i = Math.floor((p.x - r) / 10); i <= Math.floor((p.x + r) / 10); i++)
        for (let j = Math.floor((p.y - r) / 10); j <= Math.floor((p.y + r) / 10); j++)
          for (const [ax, ay, bx, by] of this.cells.get(`${i},${j}`) ?? []) {
            const dx = bx - ax, dy = by - ay;
            const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
            const ox = p.x - ax - t * dx, oy = p.y - ay - t * dy, d = Math.hypot(ox, oy);
            if (d < r && d > 1e-6) { p.x += (ox / d) * (r - d); p.y += (oy / d) * (r - d); }
          }
  }
}

function bareTree() {
  const parts: THREE.BufferGeometry[] = [];
  const limb = (from: THREE.Vector3, dir: THREE.Vector3, len: number, r: number, depth: number, seed: number) => {
    const g = new THREE.CylinderGeometry(r * 0.55, r, len, 4, 1, true);
    g.translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    g.translate(from.x, from.y, from.z);
    parts.push(g);
    if (!depth) return;
    const tip = from.clone().addScaledVector(dir, len * 0.95);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rand(seed + i) * 1.2, spread = 0.45 + rand(seed + i + 9) * 0.35;
      const d = new THREE.Vector3(Math.cos(a) * spread, 1, Math.sin(a) * spread).normalize().add(dir.clone().multiplyScalar(0.4)).normalize();
      limb(tip, d, len * (0.62 + rand(seed + i + 20) * 0.15), r * 0.5, depth - 1, seed * 5 + i + 1);
    }
  };
  limb(new THREE.Vector3(), new THREE.Vector3(0, 1, 0), 0.38, 0.022, 2, 3);
  const g = mergeGeometries(parts)!;
  g.computeBoundingBox();
  const h = g.boundingBox!.max.y;
  return g.scale(1 / h, 1 / h, 1 / h);
}

function box(w: number, h: number, d: number, y: number, x = 0, z = 0) {
  return new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
}

export class Scenery {
  readonly scene = new THREE.Scene();
  readonly obstacles: Obstacles;
  /** How far small things are drawn, in metres. */
  detailRange = 290;
  private readonly sun: THREE.DirectionalLight;
  private readonly toSun: THREE.Vector3;
  private queue: string[] = [];
  private lamps: THREE.Vector3[] = [];
  private lights: THREE.PointLight[] = [];
  private readonly special = new Map<string, THREE.Material>();
  private readonly mirrors: { mirror: Mirror; own: THREE.Object3D }[] = [];
  private readonly cars: ReturnType<typeof vehicleMaterials>;
  /** Small things, only drawn when the player is near. */
  private readonly details: { x: number; y: number; group: THREE.Group }[] = [];
  private readonly plates: NamePlates;
  private readonly festive: ReturnType<typeof decorMaterials>;
  /** One big tree per neighbourhood, by map chunk. */
  private readonly squares = new Map<string, [number, number]>();
  private readonly mats;
  private readonly shapes;

  constructor(private world: World, readonly mode: Mode) {
    this.obstacles = new Obstacles(world.ways.filter((w) => w[0] === "foot" || w[0] === "bike").map((w) => points(w[3])));
    const night = mode === "night";
    const haze = new THREE.Color(night ? "#1a2140" : "#e4ebee");
    this.scene.background = haze;
    this.scene.fog = new THREE.Fog(haze, night ? 40 : 120, night ? 380 : 700);
    this.scene.add(new THREE.HemisphereLight(night ? "#5a6c9c" : "#dcebfb", night ? "#1c1a1c" : "#b5ab98", night ? 0.7 : 3.1));
    // The real sun stands only 7.5 degrees high on 31 December at 10:00, which leaves the streets gloomy.
    // It is raised here to 24 degrees, for a bright winter morning with the light from the right side.
    const sun = new THREE.DirectionalLight(night ? "#8fa4d8" : "#fff0d8", night ? 0.25 : 3.4);
    if (night) sun.position.set(-0.4, 1, 0.3); else sun.position.set(0.62, 0.42, 0.72);
    this.scene.add(sun, sun.target);
    this.sun = sun;
    this.toSun = sun.position.clone().normalize();
    this.scene.add(sky(night, this.toSun));
    Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 40, bottom: -40, near: 10, far: 420 });
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.12;

    const around = surroundings(night);
    this.cars = vehicleMaterials(night, around);
    this.plates = new NamePlates(world.names, night);
    this.festive = decorMaterials(night);
    for (const hood of world.neighbourhoods) {
      // Next to the bench closest to the middle, which is usually a green or a square.
      const ring = points(hood.rings[0]), cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      let best: { key: string; x: number; y: number } | null = null, near = 350;
      for (const [key, chunk] of Object.entries(world.chunks)) for (const p of chunk.props.bench ?? []) {
        const x = p[0] / 100, y = p[1] / 100, d = Math.hypot(x - cx, y - cy), clear = chunk.buildings.every((b) => Math.hypot(b.o[0] / 100 - x, b.o[1] / 100 - y) > 16);
        if (d < near && clear) { near = d; best = { key, x: x + 3.5, y: y + 3.5 }; }
      }
      if (best) this.squares.set(best.key, [best.x, best.y]);
    }
    const pave = { brick: paving("brick"), slab: paving("slab"), noise: paving("noise") };
    this.mats = {
      walls: Object.fromEntries(MATERIALS.map((m) => [m, new THREE.MeshLambertMaterial({ map: wallTexture(m), vertexColors: true })])),
      roof: new THREE.MeshLambertMaterial({ map: wallTexture("roof"), vertexColors: true }),
      frame: new THREE.MeshLambertMaterial({ vertexColors: true }),
      glass: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 140, specular: night ? "#223" : "#ffffff", envMap: around, combine: THREE.MixOperation, reflectivity: night ? 0.3 : 0.62 }),
      lit: new THREE.MeshBasicMaterial({ vertexColors: true }),
      number: new THREE.MeshLambertMaterial({ map: numberTexture(), vertexColors: true, emissive: "#ffffff", emissiveIntensity: night ? 0.12 : 0 }),
      lawn: new THREE.MeshLambertMaterial({ map: pave.noise, color: "#6f8a4a" }),
      path: new THREE.MeshLambertMaterial({ map: pave.slab, color: "#8f8a83" }),
      hedge: new THREE.MeshLambertMaterial({ map: wallTexture("leaves"), color: "#5a6b3c" }),
      bush: new THREE.MeshLambertMaterial({ map: wallTexture("leaves"), color: "#66693f" }),
      ground: Object.fromEntries(Object.entries(GROUND).map(([k, [color, tex]]) =>
        [k, new THREE.MeshLambertMaterial({ color, map: pave[tex], depthTest: false, depthWrite: false })])),
      bark: new THREE.MeshLambertMaterial({ color: "#5b4c40" }),
      needle: new THREE.MeshLambertMaterial({ color: "#2f4a30" }),
      metal: new THREE.MeshLambertMaterial({ color: "#4a4f55" }),
      wood: new THREE.MeshLambertMaterial({ color: "#8a6a4a" }),
      green: new THREE.MeshLambertMaterial({ color: "#3f5a47" }),
      sign: new THREE.MeshLambertMaterial({ color: "#2f62b5" }),
      bulb: new THREE.MeshBasicMaterial({ color: night ? "#ffe2ae" : "#d8dadc" }),
      pool: new THREE.MeshBasicMaterial({ map: lightPool(), transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }),
      fence: new THREE.MeshLambertMaterial({ color: "#6d665c", side: THREE.DoubleSide }),
    };
    const pool = new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2);
    this.shapes = {
      tree: bareTree(), conifer: new THREE.ConeGeometry(0.24, 0.9, 7).translate(0, 0.55, 0),
      pole: new THREE.CylinderGeometry(0.05, 0.08, 5, 6).translate(0, 2.5, 0),
      head: new THREE.CylinderGeometry(0.24, 0.16, 0.3, 8).translate(0, 5.1, 0), pool,
      bench: mergeGeometries([box(1.7, 0.07, 0.45, 0.42), box(1.7, 0.35, 0.06, 0.55, 0, -0.22), box(0.08, 0.42, 0.4, 0, 0.7), box(0.08, 0.42, 0.4, 0, -0.7)])!,
      bin: new THREE.CylinderGeometry(0.24, 0.2, 0.95, 8).translate(0, 0.48, 0),
      bollard: new THREE.CylinderGeometry(0.07, 0.07, 0.9, 6).translate(0, 0.45, 0),
      cabinet: box(0.9, 1.2, 0.4, 0),
      rack: mergeGeometries([box(0.05, 0.8, 0.05, 0, -0.35), box(0.05, 0.8, 0.05, 0, 0.35), box(0.75, 0.05, 0.05, 0.8)])!,
      signpole: new THREE.CylinderGeometry(0.03, 0.03, 2.4, 5).translate(0, 1.2, 0),
      corner: new THREE.CylinderGeometry(0.035, 0.035, 2.8, 6).translate(0, 1.4, 0),
      signface: new THREE.CylinderGeometry(0.3, 0.3, 0.03, 16).rotateX(Math.PI / 2).translate(0, 2.4, 0.04),
      bush: new THREE.IcosahedronGeometry(1, 1).translate(0, 0.45, 0).scale(1, 0.72, 1),
      play: mergeGeometries([box(0.1, 2.2, 0.1, 0, -1.2), box(0.1, 2.2, 0.1, 0, 1.2), box(2.5, 0.1, 0.1, 2.2)])!,
    };
    const base = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: GROUND.grass[0], depthTest: false, depthWrite: false }));
    base.renderOrder = -100;
    this.scene.add(base);
    if (night) for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight("#ffd9a0", 40, 22, 1.8);
      this.lights.push(l);
      this.scene.add(l);
    }
    for (const l of world.landmarks) {
      if (l.kind === "ring-bridge") { this.scene.add(ringBridge(l, night)); continue; }
      if (l.kind === "printed-concrete") { this.special.set(l.building, printedConcrete()); continue; }
      const mirror = new Mirror(this.scene, new THREE.Vector3(l.at[0], 3, -l.at[1])), own = mirrorHouse(l, mirror.material);
      this.scene.add(own);
      this.mirrors.push({ mirror, own });
      l.footprint.forEach(([x, y], i) => { const [bx, by] = l.footprint[(i + 1) % l.footprint.length]; this.obstacles.add(x, y, bx, by); });
    }
    this.raisedPaths();
    this.queue = Object.keys(world.chunks);
  }

  /** Bridges with railings, and ramps on grass banks. */
  private raisedPaths() {
    const top = new Mesher(), bank = new Mesher(), steel = new Mesher(), up = new THREE.Vector3(0, 1, 0), none = (): [number, number] => [0, 0];
    const quad = (m: Mesher, p: THREE.Vector3[], n: THREE.Vector3, uv: (p: THREE.Vector3) => [number, number] = none) => { m.tri(p[0], p[1], p[2], n, uv); m.tri(p[0], p[2], p[3], n, uv); };
    for (const [kind, half, ...c] of this.world.decks) {
      if (kind === 2) continue;
      const [ax, ay, az, bx, by, bz] = c.map((v) => v / 100), r = half / 100, len = Math.hypot(bx - ax, by - ay) || 1;
      const ux = (bx - ax) / len, uy = (by - ay) / len;
      // Slight overlap hides the gaps on the outside of bends.
      const at = (end: 0 | 1, side: number, z: number) => new THREE.Vector3((end ? bx + ux * 0.4 : ax - ux * 0.4) - uy * side, z, -((end ? by + uy * 0.4 : ay - uy * 0.4) + ux * side));
      quad(top, [at(0, r, az + 0.02), at(1, r, bz + 0.02), at(1, -r, bz + 0.02), at(0, -r, az + 0.02)], up, (p) => [p.x, p.z]);
      for (const s of [r, -r]) {
        const side = Math.sign(s), n = new THREE.Vector3(-uy * side, 0, -ux * side);
        if (kind === 0) {
          const foot = (z: number) => s + side * z * 1.4;
          quad(bank, [at(0, s, az), at(1, s, bz), at(1, foot(bz), 0), at(0, foot(az), 0)], n.clone().add(up).normalize());
          continue;
        }
        quad(steel, [at(0, s, az), at(1, s, bz), at(1, s, bz - 0.45), at(0, s, az - 0.45)], n);
        quad(steel, [at(0, s, az + 1.15), at(1, s, bz + 1.15), at(1, s, bz + 1.05), at(0, s, az + 1.05)], n);
        quad(steel, [at(0, s, az + 0.65), at(1, s, bz + 0.65), at(1, s, bz + 0.6), at(0, s, az + 0.6)], n);
      }
      if (kind === 1) quad(steel, [at(0, r, az - 0.45), at(1, r, bz - 0.45), at(1, -r, bz - 0.45), at(0, -r, az - 0.45)], up.clone().negate());
    }
    const add = (m: Mesher, color: string) => { if (m.pos.length) this.scene.add(new THREE.Mesh(m.geometry(), new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }))); };
    add(top, GROUND.cycleway[0]);
    add(bank, GROUND.grass[0]);
    add(steel, "#c9ced2");
  }

  /** Build the nearest missing chunk. Returns false once everything is built. */
  buildNext(x: number, y: number) {
    if (!this.queue.length) return false;
    const s = this.world.chunkSize;
    const away = (k: string) => { const [i, j] = k.split(",").map(Number); return Math.hypot((i + 0.5) * s - x, (j + 0.5) * s - y); };
    let best = 0;
    this.queue.forEach((k, i) => { if (away(k) < away(this.queue[best])) best = i; });
    this.buildChunk(this.queue.splice(best, 1)[0]);
    return true;
  }

  private buildChunk(key: string) {
    const chunk = this.world.chunks[key], group = new THREE.Group(), up = new THREE.Vector3(0, 1, 0);
    for (const [kind, polys] of Object.entries(chunk.ground)) {
      const m = new Mesher();
      for (const rings of polys)
        triangulate(rings.map((r) => points(r).map(([x, y]) => new THREE.Vector3(x, 0, -y))), up,
          (a, b, c) => m.tri(a, b, c, up, (p) => [p.x, p.z]));
      const mesh = new THREE.Mesh(m.geometry(), this.mats.ground[kind]);
      mesh.renderOrder = -90 + this.world.groundOrder.indexOf(kind);
      group.add(mesh);
    }
    const parts = new HouseParts(), night = this.mode === "night";
    const block = (a: THREE.Vector3, b: THREE.Vector3) => this.obstacles.addOpen(a.x, -a.z, b.x, -b.z);
    for (const b of chunk.buildings) {
      const look = this.special.get(b.id), own = look ? new Mesher() : null;
      house(b, this.world, parts, night, own, block);
      if (own && look) group.add(new THREE.Mesh(own.geometry(), look));
    }
    const put = (m: Mesher, mat: THREE.Material) => { if (m.pos.length) group.add(new THREE.Mesh(m.geometry(), mat)); };
    for (const m of MATERIALS) put(parts.walls[m], this.mats.walls[m]);
    put(parts.roofs, this.mats.roof);
    put(parts.frames, this.mats.frame);
    put(parts.glass, this.mats.glass);
    put(parts.lit, this.mats.lit);
    put(parts.lawn, this.mats.lawn);
    put(parts.path, this.mats.path);
    put(parts.hedge, this.mats.hedge);
    const [ci, cj] = key.split(",").map(Number), s = this.world.chunkSize, detail = new THREE.Group();
    this.details.push({ x: (ci + 0.5) * s, y: (cj + 0.5) * s, group: detail });
    group.add(detail);
    if (parts.numbers.pos.length) detail.add(new THREE.Mesh(parts.numbers.geometry(), this.mats.number));
    const d = parts.decor, square = this.squares.get(key);
    // Every third lamp carries a star.
    for (const p of chunk.props.lamp ?? []) if (rand(p[0] + p[1] * 3) < 0.34) lampStar(d, p[0] / 100, p[1] / 100, p[0]);
    if (square) squareTree(d, ...square);
    put(d.solid, this.festive.solid);
    put(d.bright, this.festive.bright);
    put(d.banners, this.festive.banner);
    if (d.points.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(d.points, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(d.colors, 3));
      group.add(new THREE.Points(g, this.festive.lights));
    }
    const signs = new Mesher();
    for (const [x, y, ...plates] of chunk.props.corner ?? []) this.plates.corner(signs, x / 100, y / 100, plates);
    if (signs.pos.length) detail.add(new THREE.Mesh(signs.geometry(), this.plates.material));
    this.shrubs(chunk.props.shrub ?? [], group, detail, parts.bushes);
    this.parked(chunk.props.park ?? [], detail);
    this.props(chunk.props, group);
    group.traverse((o) => {
      o.matrixAutoUpdate = false;
      if (o instanceof THREE.Mesh) { o.receiveShadow = true; o.castShadow = o.renderOrder >= 0; }
    });
    this.scene.add(group);
  }

  /** Hedges are clipped blocks; other planting is a cluster of rounded bushes. */
  private shrubs(list: any[][], group: THREE.Group, detail: THREE.Group, balls: [number, number, number, number][]) {
    const hedge = new Mesher(), up = new THREE.Vector3(0, 1, 0);
    for (const [kind, cm, flat] of list as [string, number, number[][]][]) {
      const h = cm / 100, rings = flat.map((r) => points(r));
      if (kind === "hedge") {
        for (const ring of rings) ring.forEach(([ax, ay], i) => {
          const [bx, by] = ring[(i + 1) % ring.length], n = new THREE.Vector3(by - ay, 0, bx - ax).normalize(), len = Math.hypot(bx - ax, by - ay);
          // The side that faces outwards depends on the direction of the outline, so draw both.
          for (const m of [n, n.clone().negate()]) hedge.quad([new THREE.Vector3(ax, 0, -ay), new THREE.Vector3(bx, 0, -by), new THREE.Vector3(bx, h, -by), new THREE.Vector3(ax, h, -ay)], m, undefined, (p) => [Math.hypot(p.x - ax, p.z + ay) / 1.2, p.y / 1.2]);
          if (h > 0.6 && len > 0.3) this.obstacles.addOpen(ax, ay, bx, by);
        });
        triangulate(rings.map((r) => r.map(([x, y]) => new THREE.Vector3(x, h, -y))), up, (a, b, c) => hedge.tri(a, b, c, up, (p) => [p.x / 1.2, p.z / 1.2]));
        continue;
      }
      const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, d = Math.max(...ys) - y0;
      const step = Math.max(0.7, h * 0.75, Math.sqrt((w * d) / 260));
      for (let i = 0; i * step <= w; i++) for (let j = 0; j * step <= d; j++) {
        const s = i * 7919 + j * 104729 + Math.round(x0 * 100), x = x0 + (i + rand(s) * 0.8) * step, y = y0 + (j + rand(s + 1) * 0.8) * step;
        if (insideRing([x, y], rings[0]) && !rings.slice(1).some((r) => insideRing([x, y], r))) balls.push([x, y, h * (0.75 + rand(s + 2) * 0.45), step * (0.62 + rand(s + 3) * 0.25)]);
      }
    }
    if (hedge.pos.length) group.add(new THREE.Mesh(hedge.geometry(), this.mats.hedge));
    if (!balls.length) return;
    const mesh = new THREE.InstancedMesh(this.shapes.bush, this.mats.bush, balls.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    balls.forEach(([x, y, h, r], i) => {
      q.setFromAxisAngle(up, rand(i) * 6.28);
      mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0, -y), q, new THREE.Vector3(r, h, r)));
      mesh.setColorAt(i, c.setScalar(0.75 + rand(i + 5) * 0.45));
    });
    detail.add(mesh);
  }

  /** Parked cars: driveways and bays are half empty at ten in the morning and nearly full at night. */
  private parked(list: number[][], detail: THREE.Group) {
    const share = this.mode === "night" ? 0.82 : 0.48, taken = list.filter((p) => rand(p[0] * 5 + p[1] * 3) < share && !this.obstacles.nearPath(p[0] / 100, p[1] / 100, 2.4));
    if (!taken.length) return;
    const up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    const kind = (p: number[]) => pickCar(rand(p[0] * 11 + p[1] * 7 + 3));
    CARS.forEach((model, k) => {
      const mine = taken.filter((p) => kind(p) === k);
      if (!mine.length) return;
      const mesh = new THREE.InstancedMesh(model.parked, this.cars.body, mine.length);
      mine.forEach(([x, y, deg], i) => {
        const s = x * 11 + y * 7;
        q.setFromAxisAngle(up, ((deg + (rand(s) > 0.5 ? 180 : 0) + (rand(s + 1) - 0.5) * 4) * Math.PI) / 180);
        mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x / 100, 0, -y / 100), q, one));
        mesh.setColorAt(i, model.colors[Math.floor(rand(s + 2) * model.colors.length)]);
      });
      detail.add(mesh);
    });
    for (const [x, y, deg] of taken) {
      const a = (deg * Math.PI) / 180, half = CARS[kind([x, y])].length / 2 - 0.05, lx = Math.cos(a) * half, ly = Math.sin(a) * half, wx = -Math.sin(a) * 0.85, wy = Math.cos(a) * 0.85, cx = x / 100, cy = y / 100;
      const c = [[lx + wx, ly + wy], [-lx + wx, -ly + wy], [-lx - wx, -ly - wy], [lx - wx, ly - wy]];
      c.forEach(([px, py], i) => { const [qx, qy] = c[(i + 1) % 4]; this.obstacles.add(cx + px, cy + py, cx + qx, cy + qy); });
    }
  }

  private props(props: Record<string, any[][]>, group: THREE.Group) {
    const place = (list: any[][], geo: THREE.BufferGeometry, mat: THREE.Material, size = (_: any[]) => 1, order = 0) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length), m = new THREE.Matrix4(), q = new THREE.Quaternion();
      list.forEach((p, i) => {
        const s = size(p);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(p[0] + p[1]) * Math.PI * 2);
        mesh.setMatrixAt(i, m.compose(new THREE.Vector3(p[0] / 100, 0, -p[1] / 100), q, new THREE.Vector3(s, s, s)));
      });
      mesh.renderOrder = order;
      group.add(mesh);
    };
    const { mats, shapes } = this, get = (k: string) => props[k] ?? [];
    const height = (p: any[]) => (p[2] || 7) * (0.8 + rand(p[0] * 3 + p[1]) * 0.2);
    place(get("tree").filter((p) => !EVERGREEN.has(p[3])), shapes.tree, mats.bark, height);
    place(get("tree").filter((p) => EVERGREEN.has(p[3])), shapes.conifer, mats.needle, height);
    place(get("lamp"), shapes.pole, mats.metal);
    place(get("lamp"), shapes.head, mats.bulb);
    if (this.mode === "night") {
      place(get("lamp"), shapes.pool, mats.pool, undefined, -50);
      for (const p of get("lamp")) this.lamps.push(new THREE.Vector3(p[0] / 100, 4.8, -p[1] / 100));
    }
    place(get("bench"), shapes.bench, mats.wood);
    place(get("bin"), shapes.bin, mats.green);
    place(get("bollard"), shapes.bollard, mats.metal);
    place(get("cabinet"), shapes.cabinet, mats.green);
    place(get("bikerack"), shapes.rack, mats.metal);
    place(get("sign"), shapes.signpole, mats.metal);
    place(get("corner"), shapes.corner, mats.metal);
    place(get("sign"), shapes.signface, mats.sign);
    place(get("play"), shapes.play, mats.wood);
    const fence = new Mesher();
    for (const [kind, flat] of get("fence")) {
      const h = kind === "geluidsscherm" ? 3 : kind === "muur" ? 1.6 : 1.1, line = points(flat);
      for (let i = 0; i + 1 < line.length; i++) {
        const [ax, ay] = line[i], [bx, by] = line[i + 1], n = new THREE.Vector3(by - ay, 0, bx - ax).normalize();
        const p = [[ax, 0, -ay], [bx, 0, -by], [bx, h, -by], [ax, h, -ay]].map((c) => new THREE.Vector3(c[0], c[1], c[2]));
        fence.tri(p[0], p[1], p[2], n, () => [0, 0]);
        fence.tri(p[0], p[2], p[3], n, () => [0, 0]);
        this.obstacles.addOpen(ax, ay, bx, by);
      }
    }
    if (fence.pos.length) group.add(new THREE.Mesh(fence.geometry(), mats.fence));
  }

  /** Sun shadows around the player; only worth it by day. */
  shadows(on: boolean) { this.sun.castShadow = on && this.mode === "day"; }

  dispose() {
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }

  /** Reflections need the renderer; call this once per frame. */
  reflect(dt: number, renderer: THREE.WebGLRenderer) {
    this.festive.time.value += dt;
    for (const { mirror, own } of this.mirrors) {
      // Wait until the surroundings exist, or the glass would show an empty field.
      if (!this.queue.length) mirror.update(dt, renderer, own);
    }
  }

  /** Move the few real lights to the street lamps closest to the player. */
  update(x: number, y: number) {
    for (const d of this.details) d.group.visible = Math.hypot(d.x - x, d.y - y) < this.detailRange;
    if (this.sun.castShadow) {
      this.sun.target.position.set(x, 0, -y);
      this.sun.position.copy(this.sun.target.position).addScaledVector(this.toSun, 200);
    }
    if (!this.lights.length) return;
    const near = this.lamps.filter((l) => Math.abs(l.x - x) < 45 && Math.abs(l.z + y) < 45)
      .sort((a, b) => Math.hypot(a.x - x, a.z + y) - Math.hypot(b.x - x, b.z + y));
    this.lights.forEach((l, i) => { l.visible = true; l.intensity = near[i] ? 40 : 0; if (near[i]) l.position.copy(near[i]); });
  }
}
