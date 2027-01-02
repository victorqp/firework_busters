import * as THREE from "three";
import "./tone.ts";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { drawFace } from "./faces.ts";
import { fuel } from "./fuel.ts";
import { drawStand, drawVaults, vaultWalls } from "./vaults.ts";
import { Mirror, mirrorHouse, printedConcrete, ringBridge } from "./landmarks.ts";
import { decorMaterials, lampStar, squareTree } from "./decor.ts";
import { NamePlates, numberTexture } from "./lettering.ts";
import { groundFloor, HouseParts, MATERIALS, house, type Material } from "./houses.ts";
import { surroundings } from "./reflection.ts";
import { sky } from "./sky.ts";
import { Mesher, triangulate } from "./mesher.ts";
import { barsTexture, netTexture, groundTexture, lightPool, rand, wallTexture, type Ground } from "./textures.ts";
import { barkTint, treeKind, VARIANTS, winterTree, type TreeKind } from "./trees.ts";
import { photograph } from "./photos.ts";
import { emboss, grounded } from "./daylight.ts";
import { ripple, TIDE } from "./water.ts";
import { boats, type Berth } from "./boats.ts";
import { canals, drop } from "./canal.ts";
import { FURNITURE, furniture, modelFor } from "./furniture.ts";
import { canopy, signLook, signTexture, type Sign } from "./storefront.ts";
import { terrain } from "./terrain.ts";
import { onPlane, Relief, type Plane } from "../shared/relief.ts";
import { CARS, pickCar, vehicleMaterials } from "./vehicles.ts";
import { insideRing } from "../shared/places.ts";
import { fringe, hedge as clipped, leafPicture, twigMesh } from "./hedges.ts";
import { openingMaterial } from "./openings.ts";
import { carport, carportFence, garageDoor, type Carport, type GarageDoor } from "./carports.ts";
import { pitches, pitchMaterials } from "./pitches.ts";
import { doorsteps, edgeMaterials, edging, grates, halts, lids, overgrown, rails, slopes, zebras } from "./edges.ts";
import { points, roleOf, type Building, type World } from "./world.ts";
import { meadow, strawMaterial } from "./meadow.ts";
import { conifer, coniferStem, pineCrown, pineStem } from "./evergreens.ts";
import { passage, passageWalls, type Passage } from "./passages.ts";

export type Mode = "day" | "night";

const GROUND: Record<string, [string, Ground]> = {
  grass: ["#7f9c54", "grass"], woods: ["#6f6945", "litter"], yard: ["#a39b89", "slab"], sand: ["#d6c293", "sand"],
  water: ["#46616f", "water"], paving: ["#aea89e", "slab"], asphalt: ["#737375", "asphalt"], brickroad: ["#a88376", "brick"],
  parking: ["#8b7e79", "brick"], footway: ["#beb7ac", "slab"], cycleway: ["#b46153", "cycle"], busway: ["#858080", "asphalt"],
};
/** The same for what a role can be laid with besides that. */
const MADE: Record<string, [string, Ground]> = { gravel: ["#b8a98a", "sand"], tar: ["#77777a", "asphalt"], brick: ["#a07a6c", "brick"], stone: ["#96928c", "brick"], sett: ["#8f8b85", "brick"], slab: ["#b4aca2", "slab"], grass: ["#8b9366", "brick"], rough: ["#a89a62", "grass"] };
const lookOf = (kind: string): [string, Ground] => { const [role, made] = kind.split("."); return made ? (role === "cycleway" && made !== "tar" && made !== "gravel" ? ["#b0705f", MADE[made][1]] : MADE[made]) : GROUND[kind]; };
/** Garden fences after some winters. */
const BOARDS = ["#8a7f72", "#7b6b58", "#93897c", "#6c5f50", "#857561"].map((c) => new THREE.Color(c));
const EVERGREEN = new Set(["Pinus", "Picea", "Abies", "Ilex", "Taxus", "Cedrus", "Pseudotsuga"]);

/** From a to b; the last part is the outline of the closed thing it belongs to, such as a parked car. */
type Wall = [number, number, number, number, [number, number][]?];

/** Walls that block walking, in a hash grid. */
export class Obstacles {
  /** Paths that must stay open: walls and fences get a gap where one passes through. */
  constructor(private paths: [number, number][][] = []) {
    for (const line of paths) for (let i = 0; i + 1 < line.length; i++) {
      const [[ax, ay], [bx, by]] = [line[i], line[i + 1]];
      this.spread(this.open, [ax, ay, bx, by]);
    }
  }
  private open = new Map<string, Wall[]>();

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
    const len = Math.hypot(bx - ax, by - ay), cuts: [number, number][] = [], seen = new Set<unknown>();
    if (!len) return;
    for (let i = Math.floor(Math.min(ax, bx) / 10); i <= Math.floor(Math.max(ax, bx) / 10); i++)
      for (let j = Math.floor(Math.min(ay, by) / 10); j <= Math.floor(Math.max(ay, by) / 10); j++)
        for (const s of this.open.get(`${i},${j}`) ?? []) {
          if (seen.has(s)) continue;
          seen.add(s);
          const ex = s[2] - s[0], ey = s[3] - s[1], den = (bx - ax) * ey - (by - ay) * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((s[0] - ax) * ey - (s[1] - ay) * ex) / den, u = ((s[0] - ax) * (by - ay) - (s[1] - ay) * (bx - ax)) / den;
          if (t < -0.02 || t > 1.02 || u < 0 || u > 1) continue;
          // A path that crosses at a slant needs a longer gap to be as wide.
          const slant = Math.abs(den) / len / (Math.hypot(ex, ey) || 1);
          cuts.push([t * len, Math.min(6, 1.5 / Math.max(slant, 0.2))]);
        }
    let from = 0;
    const gaps = cuts.map(([at, half]) => [at - half, at + half]).sort((p, q) => p[0] - q[0]);
    for (const [start, end] of [...gaps, [len, len]]) {
      const to = Math.min(len, start);
      if (to > from) this.add(ax + ((bx - ax) * from) / len, ay + ((by - ay) * from) / len, ax + ((bx - ax) * to) / len, ay + ((by - ay) * to) / len);
      from = Math.max(from, end);
    }
  }

  private cells = new Map<string, Wall[]>();
  add(ax: number, ay: number, bx: number, by: number) { this.spread(this.cells, [ax, ay, bx, by]); }
  /** Something closed. Whoever got inside in spite of everything can always walk out. */
  addBox(ring: [number, number][]) { ring.forEach(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % ring.length]; this.spread(this.cells, [ax, ay, bx, by, ring]); }); }

  /** While true nothing is added: the same walls are there already. */
  closed = false;

  private spread(cells: Map<string, Wall[]>, s: Wall) {
    if (this.closed) return;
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
    const start: [number, number] = [p.x, p.y];
    for (let pass = 0; pass < 3; pass++)
      for (let i = Math.floor((p.x - r) / 10); i <= Math.floor((p.x + r) / 10); i++)
        for (let j = Math.floor((p.y - r) / 10); j <= Math.floor((p.y + r) / 10); j++)
          for (const [ax, ay, bx, by, box] of this.cells.get(`${i},${j}`) ?? []) {
            if (box && insideRing(start, box)) continue;
            const dx = bx - ax, dy = by - ay;
            const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
            const ox = p.x - ax - t * dx, oy = p.y - ay - t * dy, d = Math.hypot(ox, oy);
            if (d < r && d > 1e-6) { p.x += (ox / d) * (r - d); p.y += (oy / d) * (r - d); }
          }
  }
}

/** A bush with lumps and dents instead of a smooth ball. */
function bushShape(seed: number) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, uv = g.attributes.uv, v = new THREE.Vector3(), dirs = Array.from({ length: 9 }, (_, i) => new THREE.Vector3(rand(seed * 97 + i) - 0.5, rand(seed * 97 + i + 40) - 0.2, rand(seed * 97 + i + 80) - 0.5).normalize());
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const lump = Math.max(...dirs.map((d) => v.dot(d))), k = Math.round(v.x * 50) * 3 + Math.round(v.y * 50) * 7 + Math.round(v.z * 50) * 13;
    v.multiplyScalar(0.72 + 0.3 * lump ** 3 + rand(k + seed) * 0.12);
    p.setXYZ(i, v.x, (v.y + 0.62) * 0.62, v.z);
    uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 1.5);
  }
  g.computeVertexNormals();
  return g;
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
  private lamps: (THREE.Vector3 & { userKey?: string })[] = [];
  private building = "";
  private lights: THREE.PointLight[] = [];
  private readonly special = new Map<string, THREE.Material>();
  private readonly mirrors: { mirror: Mirror; own: THREE.Object3D }[] = [];
  private readonly cars: ReturnType<typeof vehicleMaterials>;
  /** Small things, only drawn when the player is near. */
  private readonly details: { x: number; y: number; group: THREE.Group; all: THREE.Group; key: string; /** Slopes take a lot of memory, so they only exist close by. */ hills: THREE.Object3D | null }[] = [];
  private readonly plates: NamePlates;
  private readonly festive: ReturnType<typeof decorMaterials>;
  /** One big tree per neighbourhood, by map chunk. */
  private readonly squares = new Map<string, [number, number]>();
  private readonly edges: ReturnType<typeof edgeMaterials>;
  private readonly mats;
  private readonly shapes;
  private readonly relief: Relief;

  constructor(private world: World, readonly mode: Mode) {
    this.obstacles = new Obstacles(world.ways.filter((w) => w[0] === "foot" || w[0] === "bike").map((w) => points(w[3])));
    this.relief = new Relief(Object.fromEntries(Object.entries(world.chunks).filter(([, c]) => c.relief).map(([k, c]) => [k, c.relief!])), world.chunkSize,
      Object.fromEntries(Object.entries(world.chunks).filter(([, c]) => c.span).map(([k, c]) => [k, c.span!.map(([, rings, plane]) => [rings.map((r) => points(r)), plane] as [[number, number][][], Plane])])));
    const night = mode === "night";
    const haze = new THREE.Color(night ? "#1a2140" : "#e4ebee");
    this.scene.background = haze;
    this.scene.fog = new THREE.Fog(haze, night ? 40 : 120, night ? 380 : 700);
    this.scene.add(new THREE.HemisphereLight(night ? "#5a6c9c" : "#dde5ee", night ? "#1c1a1c" : "#9a8c78", night ? 0.62 : 2.05));
    // The real sun stands only 7.5 degrees high on 31 December at 10:00, which leaves the streets gloomy.
    // It is raised here to 24 degrees, for a bright winter morning with the light from the right side.
    const sun = new THREE.DirectionalLight(night ? "#8fa4d8" : "#ffe6c0", night ? 0.75 : 5.2);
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
    this.plates = new NamePlates(world.names, night, new Set(Object.values(world.chunks).flatMap((c) => (c.props.corner ?? []).flatMap(([, , ...plates]) => plates.filter((_, i) => i % 2 === 0)))));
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
    const kinds = [...new Set(Object.values(GROUND).map(([, t]) => t))], pave = Object.fromEntries(kinds.map((k) => [k, groundTexture(k)])) as Record<Ground, THREE.CanvasTexture>;
    const roles = [...new Set(world.groundOrder.map(roleOf))], rank = (k: string) => roles.indexOf(roleOf(k)) + (k === "grass.rough" ? 0.5 : 0); // that one lies on other grass
    const layers = world.groundOrder.map((k) => [k, lookOf(k)] as const);
    this.edges = edgeMaterials(night);
    const leafy = leafPicture();
    this.mats = {
      walls: Object.fromEntries(MATERIALS.map((m) => [m, new THREE.MeshLambertMaterial({ map: wallTexture(m), vertexColors: true })])),
      roof: new THREE.MeshLambertMaterial({ map: wallTexture("roof"), vertexColors: true }),
      frame: new THREE.MeshLambertMaterial({ vertexColors: true }),
      glass: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 140, specular: night ? "#223" : "#ffffff", envMap: around, combine: THREE.MixOperation, reflectivity: night ? 0.3 : 0.62 }),
      opening: openingMaterial(night, around),
      lit: new THREE.MeshBasicMaterial({ vertexColors: true }),
      number: new THREE.MeshLambertMaterial({ map: numberTexture(), vertexColors: true, emissive: "#ffffff", emissiveIntensity: night ? 0.12 : 0 }),
      lawn: new THREE.MeshLambertMaterial({ map: pave.grass, color: "#7f9c54" }),
      path: new THREE.MeshLambertMaterial({ map: pave.slab, color: "#8f8a83" }),
      hedge: new THREE.MeshLambertMaterial({ map: wallTexture("leaves"), color: "#8a9c5c" }),
      twig: new THREE.MeshLambertMaterial({ map: leafy, alphaTest: 0.45, color: "#8a9c5c" }), leaf: new THREE.MeshLambertMaterial({ map: leafy, alphaTest: 0.45, color: "#99995e" }),
      bush: new THREE.MeshLambertMaterial({ map: wallTexture("leaves"), color: "#99995e" }),
      ground: Object.fromEntries(layers.map(([k, [color, tex]]) =>
        [k, new THREE.MeshLambertMaterial({ color, map: pave[tex], depthTest: false, depthWrite: false })])),
      // The same on slopes, where it does need depth; each kind lies just on top of the one before.
      slope: Object.fromEntries(layers.map(([k, [color, tex]]) =>
        [k, new THREE.MeshLambertMaterial({ color, map: pave[tex], polygonOffset: true, polygonOffsetFactor: -rank(k) * 0.35, polygonOffsetUnits: -rank(k) * 3 })])),
      straw: strawMaterial(),
      // Grass and leaves that have grown over the edge of a path.
      verge: new THREE.MeshLambertMaterial({ map: pave.grass, color: GROUND.grass[0], polygonOffset: true, polygonOffsetFactor: -5.7, polygonOffsetUnits: -50 }),
      leaves: new THREE.MeshLambertMaterial({ map: pave.litter, color: GROUND.woods[0], polygonOffset: true, polygonOffsetFactor: -5.7, polygonOffsetUnits: -50 }),
      brickwall: new THREE.MeshLambertMaterial({ map: wallTexture("brick"), color: "#9a7466" }),
      screen: new THREE.MeshLambertMaterial({ map: wallTexture("boards"), color: "#7d8070", side: THREE.DoubleSide }),
      net: new THREE.MeshBasicMaterial({ map: netTexture(), side: THREE.DoubleSide, transparent: true, depthWrite: false, opacity: night ? 0.45 : 0.8 }),
      bars: new THREE.MeshLambertMaterial({ map: barsTexture(), color: "#3c4a42", side: THREE.DoubleSide, alphaTest: 0.35 }),
      dash: new THREE.MeshLambertMaterial({ color: "#e6e2d8", polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -56 }),
      bark: new THREE.MeshLambertMaterial({ color: "#5b4c40" }),
      needle: new THREE.MeshLambertMaterial({ color: "#4d6e48", map: wallTexture("leaves") }),
      metal: new THREE.MeshLambertMaterial({ color: "#4a4f55" }),
      quay: new THREE.MeshLambertMaterial({ color: "#a59f94", map: pave.slab }), under: new THREE.MeshLambertMaterial({ color: "#14161a", polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
      object: new THREE.MeshLambertMaterial({ vertexColors: true, ...(night ? { emissive: "#0c0d10" } : {}) }),
      wood: new THREE.MeshLambertMaterial({ color: "#8a6a4a" }),
      green: new THREE.MeshLambertMaterial({ color: "#3f5a47" }),
      sign: new THREE.MeshLambertMaterial({ color: "#2f62b5" }),
      bulb: new THREE.MeshBasicMaterial({ color: night ? "#ffe2ae" : "#d8dadc" }),
      pool: new THREE.MeshBasicMaterial({ map: lightPool(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -6.4, polygonOffsetUnits: -64 }),
    };
    for (const m of [this.mats.verge, this.mats.leaves]) overgrown(m, m === this.mats.verge);
    for (const m of [this.mats.ground.water, this.mats.slope.water]) ripple(m, night);
    {
      for (const [k, m] of Object.entries(this.mats.walls) as [string, THREE.MeshLambertMaterial][]) grounded(emboss(m, k === "plaster" ? 0.4 : night ? 3 : 2.2), night ? 0.28 : 0.34);
      emboss(this.mats.roof, 1.6);
      for (const set of [this.mats.ground, this.mats.slope]) for (const k of Object.keys(set)) if (["brickroad", "footway", "paving", "parking", "cycleway", "asphalt", "grass", "woods"].includes(roleOf(k))) emboss(set[k], k === "grass" || k === "woods" ? 2.4 : k === "cycleway" || k === "asphalt" ? 0.7 : 1.8);
    }
    const pool = new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2);
    this.shapes = {
      // A pine carries its needles in a few clouds near the top.
      pine: pineCrown(),
      pinestem: pineStem(),
      conifer: conifer(),
      stem: coniferStem(),
      mast: mergeGeometries([new THREE.CylinderGeometry(0.09, 0.13, 7.6, 8).translate(0, 3.8, 0), new THREE.CylinderGeometry(0.035, 0.035, 3.2, 5).rotateZ(Math.PI / 2).translate(1.5, 6.4, 0)])!,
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
      bush: [0, 1, 2].map(bushShape), dash: new THREE.PlaneGeometry(1, 0.1).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
      play: mergeGeometries([box(0.1, 2.2, 0.1, 0, -1.2), box(0.1, 2.2, 0.1, 0, 1.2), box(2.5, 0.1, 0.1, 2.2)])!,
    };
    const base = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: pave.grass, color: GROUND.grass[0], depthTest: false, depthWrite: false }));
    const buv = base.geometry.attributes.uv;
    for (let i = 0; i < buv.count; i++) buv.setXY(i, buv.getX(i) * 8000, buv.getY(i) * 8000);
    base.renderOrder = -100;
    this.base = base.material as THREE.MeshLambertMaterial;
    this.scene.add(base);
    if (night) for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight("#ffd9a0", 40, 22, 1.8);
      this.lights.push(l);
      this.scene.add(l);
    }
    for (const l of world.landmarks) {
      if (l.kind === "name" || l.kind === "stand") continue; // only a name on the map
      if (l.kind === "ring-bridge") { this.scene.add(ringBridge(l, night)); continue; }
      if (l.kind === "printed-concrete") { this.special.set(l.building, printedConcrete()); continue; }
      if (l.kind === "vaults" || l.kind === "loose") { for (const [[ax, ay], [bx, by]] of vaultWalls(l)) this.obstacles.add(ax, ay, bx, by); continue; }
      const mirror = new Mirror(this.scene, new THREE.Vector3(l.at[0], 3, -l.at[1])), own = mirrorHouse(l, mirror.material);
      this.scene.add(own);
      this.mirrors.push({ mirror, own });
      l.footprint.forEach(([x, y], i) => { const [bx, by] = l.footprint[(i + 1) % l.footprint.length]; this.obstacles.add(x, y, bx, by); });
    }
    this.raisedPaths();
    this.queue = Object.keys(world.chunks);
  }

  /** Bridges over roads with their railings, and what leads up to them where that is no embankment. */
  private raisedPaths() {
    let gone = 0;
    const top = new Mesher(), path = new Mesher(), steel = new Mesher(), line = new Mesher(), up = new THREE.Vector3(0, 1, 0), none = (): [number, number] => [0, 0];
    const quad = (m: Mesher, p: THREE.Vector3[], n: THREE.Vector3, uv: (p: THREE.Vector3) => [number, number] = none) => { m.tri(p[0], p[1], p[2], n, uv); m.tri(p[0], p[2], p[3], n, uv); };
    for (const [kind, half, ...c] of this.world.decks) {
      const [ax, ay, az, bx, by, bz] = c.map((v) => v / 100), r = half / 100, len = Math.hypot(bx - ax, by - ay) || 1;
      const ux = (bx - ax) / len, uy = (by - ay) / len;
      // A broken white line down the middle of a cycle bridge, a metre on and two metres off.
      if (half > 150) for (let a = (3 - (gone % 3)) % 3; a + 0.5 < len; a += 3) { const p = (s: number, side: number) => { const t = Math.min(len, s) / len; return new THREE.Vector3(ax + (bx - ax) * t - uy * side, az + (bz - az) * t + 0.045, -(ay + (by - ay) * t + ux * side)); }; quad(line, [p(a, 0.05), p(a + 1, 0.05), p(a + 1, -0.05), p(a, -0.05)], up); }
      gone += len;
      // Slight overlap hides the gaps on the outside of bends.
      const at = (end: 0 | 1, side: number, z: number) => new THREE.Vector3((end ? bx + ux * 0.4 : ax - ux * 0.4) - uy * side, z, -((end ? by + uy * 0.4 : ay - uy * 0.4) + ux * side));
      quad(half > 150 ? top : path, [at(0, r, az + 0.02), at(1, r, bz + 0.02), at(1, -r, bz + 0.02), at(0, -r, az + 0.02)], up, (p) => [p.x, p.z]);
      if (kind === 2) continue; // the sides of a landmark are its own
      for (const s of [r, -r]) {
        const side = Math.sign(s), n = new THREE.Vector3(-uy * side, 0, -ux * side);
        quad(steel, [at(0, s, az), at(1, s, bz), at(1, s, bz - 0.45), at(0, s, az - 0.45)], n);
        quad(steel, [at(0, s, az + 1.15), at(1, s, bz + 1.15), at(1, s, bz + 1.05), at(0, s, az + 1.05)], n);
        quad(steel, [at(0, s, az + 0.65), at(1, s, bz + 0.65), at(1, s, bz + 0.6), at(0, s, az + 0.6)], n);
      }
      if (kind === 1) quad(steel, [at(0, r, az - 0.45), at(1, r, bz - 0.45), at(1, -r, bz - 0.45), at(0, -r, az - 0.45)], up.clone().negate());
    }
    const add = (m: Mesher, color: string) => { if (m.pos.length) this.scene.add(new THREE.Mesh(m.geometry(), new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }))); };
    if (top.pos.length) this.scene.add(new THREE.Mesh(top.geometry(), this.mats.slope.cycleway));
    if (path.pos.length) this.scene.add(new THREE.Mesh(path.geometry(), this.mats.slope.footway));
    add(steel, "#c9ced2"); 
    // Just above the deck, and never hidden by it.
    if (line.pos.length) this.scene.add(new THREE.Mesh(line.geometry(), new THREE.MeshLambertMaterial({ color: "#eceae2", side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -40 })));
  }

  /** The chunk that is being built, and how far that is. */
  private work: { key: string; steps: Generator<void | "picture"> } | null = null;
  /**
   * Build the nearest missing chunk within reach. Returns false when there is none.
   * With a number of milliseconds it does a part of the work and goes on in the next picture:
   * a whole block of an old town takes half a second, in which the game would stand still.
   */
  buildNext(x: number, y: number, reach = Infinity, ms = Infinity) {
    const s = this.world.chunkSize, began = performance.now();
    const away = (k: string) => { const [i, j] = k.split(",").map(Number); return Math.hypot((i + 0.5) * s - x, (j + 0.5) * s - y); };
    if (!this.work) {
      if (!this.queue.length) { this.settled = true; return false; }
      let best = 0;
      this.queue.forEach((k, i) => { if (away(k) < away(this.queue[best])) best = i; });
      if (away(this.queue[best]) > reach) { this.settled = true; return false; }
      const [key] = this.queue.splice(best, 1);
      this.work = { key, steps: this.chunk(key) };
    }
    // Nobody may walk into a block whose walls are not there yet, so what is near goes faster.
    const near = away(this.work.key), time = near < s * 0.75 ? Infinity : near < s * 1.5 ? ms * 2 : ms;
    this.building = this.work.key;
    this.obstacles.closed = this.solid.has(this.building);
    for (;;) {
      const step = this.work.steps.next();
      if (step.done) { this.solid.add(this.building); this.work = null; break; }
      if (time !== Infinity && (step.value === "picture" || performance.now() - began > time)) break;
    }
    this.obstacles.closed = false;
    return true;
  }

  /** Chunks that were built once keep their obstacles, which are small; only the pictures go. */
  private readonly solid = new Set<string>();
  /** Take down what is far away, or a whole old town would not fit into a phone. */
  private release(x: number, y: number, beyond: number) {
    for (let i = this.details.length - 1; i >= 0; i--) {
      const d = this.details[i];
      if (Math.hypot(d.x - x, d.y - y) < beyond) continue;
      this.scene.remove(d.all);
      d.all.traverse((o) => {
        if (!(o instanceof THREE.Mesh || o instanceof THREE.Points)) return;
        // Shapes that many share stay; the lists of where they stand go.
        if (o instanceof THREE.InstancedMesh) o.dispose(); else o.geometry.dispose();
        const map = !Array.isArray(o.material) && (o.material as THREE.MeshBasicMaterial).map;
        if (map && o.userData.own) { map.dispose(); (o.material as THREE.Material).dispose(); }
      });
      this.details.splice(i, 1);
      this.lamps = this.lamps.filter((l) => l.userKey !== d.key);
      this.queue.push(d.key);
      return; // one at a time
    }
  }

  /** One chunk, step by step; after every `yield` the work may wait for the next picture. */
  private *chunk(key: string): Generator<void | "picture"> {
    const chunk = this.world.chunks[key], group = new THREE.Group(), up = new THREE.Vector3(0, 1, 0);
    for (const [kind, polys] of Object.entries(chunk.ground)) {
      const m = new Mesher();
      for (const rings of polys)
        triangulate(rings.map((r) => points(r).map(([x, y]) => new THREE.Vector3(x, 0, -y))), up,
          (a, b, c) => m.tri(a, b, c, up, (p) => [p.x, p.z]));
      const mesh = new THREE.Mesh(m.geometry(), this.mats.ground[kind]);
      mesh.renderOrder = -90 + this.world.groundOrder.indexOf(kind);
      group.add(mesh);
      yield;
    }
    group.add(terrain(key, this.relief, this.world.chunkSize, undefined, undefined, undefined, chunk.floor)!);
    yield;
    if (chunk.span) this.bridges(chunk.span, group);
    if (chunk.sheet) {
      const m = new Mesher();
      for (const [rings, cm] of chunk.sheet) triangulate(rings.map((r) => points(r).map(([x, y]) => new THREE.Vector3(x, cm / 100, -y))), up, (a, b, c) => m.tri(a, b, c, up, (p) => [p.x, p.z]));
      group.add(new THREE.Mesh(m.geometry(), this.mats.slope.water));
    }
    if (chunk.props.boat) {
      const solid = new Mesher(), lit = new Mesher();
      boats(chunk.props.boat as Berth[], (x, y) => { const c = chunk.deep?.find(([rings]) => insideRing([x, y], points(rings[0]))); const lake = chunk.sheet?.find(([rings]) => insideRing([x, y], points(rings[0]))); return c ? -drop(c[1]) : lake ? lake[1] / 100 : this.ground(x, y); }, this.mode === "night", solid, lit);
      group.add(new THREE.Mesh(solid.geometry(), this.mats.object));
      if (lit.pos.length) group.add(new THREE.Mesh(lit.geometry(), this.mats.lit));
    }
    if (chunk.deep) group.add(canals(chunk.deep, { water: this.mats.slope.water, brick: this.mats.brickwall, stone: this.mats.quay, dark: this.mats.under }));
    const parts = new HouseParts(), night = this.mode === "night";
    const block = (a: THREE.Vector3, b: THREE.Vector3) => this.obstacles.addOpen(a.x, -a.z, b.x, -b.z);
    for (const b of chunk.buildings) {
      const look = this.special.get(b.id), own = look ? new Mesher() : null;
      yield* house(b, this.world, parts, night, own, block);
      if (own && look) group.add(new THREE.Mesh(own.geometry(), look));
      yield;
    }
    const put = (m: Mesher, mat: THREE.Material) => { if (m.pos.length) group.add(new THREE.Mesh(m.geometry(), mat)); };
    for (const l of this.world.landmarks) if ((l.kind === "vaults" || l.kind === "stand" || l.kind === "loose") && `${Math.floor(l.at[0] / this.world.chunkSize)},${Math.floor(l.at[1] / this.world.chunkSize)}` === key) { if (l.kind === "vaults") drawVaults(l, parts, night); else if (l.kind === "stand") drawStand(l, parts); else for (const f of l.faces) drawFace(f, parts, night, this.ground(f.at[0], f.at[1]), new THREE.Color("#55595c"), new THREE.Color("#8a8d8e")); yield; }
    for (const m of MATERIALS) { put(parts.walls[m], this.mats.walls[m]); yield; }
    put(parts.roofs, this.mats.roof); yield;
    put(parts.frames, this.mats.frame); yield;
    put(parts.glass, this.mats.glass); yield;
    if (parts.openings.pos.length) group.add(new THREE.Mesh(yield* parts.openings.geometry(), this.mats.opening)); yield;
    put(parts.lit, this.mats.lit);
    put(parts.lawn, this.mats.lawn);
    put(parts.path, this.mats.path);
    put(parts.hedge, this.mats.hedge); yield;
    const [ci, cj] = key.split(",").map(Number), s = this.world.chunkSize, detail = new THREE.Group();
    group.add(detail);
    this.boards(parts.signs, group); yield;
    if (parts.numbers.pos.length) detail.add(new THREE.Mesh(parts.numbers.geometry(), this.mats.number));
    const d = parts.decor, square = this.squares.get(key);
    // Every third lamp carries a star.
    for (const p of chunk.props.lamp ?? []) if (rand(p[0] + p[1] * 3) < 0.34 && (p[2] ?? 500) >= 380 && (p[2] ?? 500) <= 700) lampStar(d, p[0] / 100, p[1] / 100, p[0]);
    if (square) squareTree(d, ...square);
    put(d.solid, this.festive.solid); yield;
    put(d.bright, this.festive.bright);
    put(d.banners, this.festive.banner);
    if (d.points.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(d.points, 3));
      g.setAttribute("color", new THREE.Float32BufferAttribute(d.colors, 3));
      group.add(new THREE.Points(g, this.festive.lights));
    }
    const signs = new Mesher();
    for (const [x, y, ...plates] of chunk.props.corner ?? []) this.plates.corner(signs, x / 100, y / 100, plates, this.ground(x / 100, y / 100));
    if (signs.pos.length) detail.add(new THREE.Mesh(signs.geometry(), this.plates.material));
    yield* this.shrubs(chunk.props.shrub ?? [], group, detail, parts.bushes); yield;
    this.parked(chunk.props.park ?? [], detail); yield;
    const lie = (x: number, y: number) => this.ground(x, y);
    if (chunk.edge) {
      const { base, near } = yield* edging(chunk.edge, lie, { ...this.edges, verge: this.mats.verge, leaves: this.mats.leaves, ground: this.mats.slope });
      if (base.length) group.add(...base);
      if (near.length) detail.add(...near);
    } yield;
    yield* meadow(chunk.ground["grass.rough"] ?? [], lie, this.mats.straw, detail, this.world.chunkSize, ["bench", "picnic", "bin", "toy", "board"].flatMap((k) => (chunk.props[k] ?? []).map((p): [number, number] => [(p[0] as number) / 100, (p[1] as number) / 100])));
    const rise = slopes(chunk.edge ?? []);
    yield;
    const iron = lids(chunk.props, (x, y) => lie(x, y) + rise(x, y));
    yield;
    const steps = doorsteps(chunk.props, lie);
    yield;
    if (iron.pos.length) { const m = new THREE.Mesh(iron.geometry(), this.edges.iron); m.renderOrder = -51; detail.add(m); }
    const open = grates(chunk.props, lie);
    if (open.pos.length) { const m = new THREE.Mesh(open.geometry(), this.edges.drain); m.renderOrder = -51; detail.add(m); }
    const stripes = zebras(chunk.props, lie);
    if (stripes.pos.length) { const m = new THREE.Mesh(stripes.geometry(), this.edges.paint); m.renderOrder = -52; group.add(m); }
    yield;
    if (chunk.props.pitch) {
      const { turf, lines, things } = pitches(chunk.props, lie);
      const a = new THREE.Mesh(turf.geometry(), this.pitch.turf), b = new THREE.Mesh(lines.geometry(), this.pitch.lines);
      a.renderOrder = -54; b.renderOrder = -53; group.add(a); if (lines.pos.length) group.add(b); if (things.pos.length) group.add(new THREE.Mesh(things.geometry(), this.mats.object));
      yield;
    }
    const track = rails(chunk.props, lie), signs2 = halts(chunk.props, lie);
    if (track.pos.length) { const m = new THREE.Mesh(track.geometry(), this.edges.rail); m.renderOrder = -50; group.add(m); }
    if (signs2.pos.length) group.add(new THREE.Mesh(signs2.geometry(), this.edges.halt));
    if (steps.pos.length) group.add(new THREE.Mesh(steps.geometry(), this.mats.object));
    yield;
    yield* this.props(chunk.props, group, detail); yield;
    group.traverse((o) => {
      o.matrixAutoUpdate = false;
      if (o instanceof THREE.Mesh) { o.receiveShadow = true; o.castShadow = o.renderOrder >= 0 && !o.userData.soft; }
    });
    // Bring it to the screen piece by piece as well: handing everything over at once also takes long.
    const pieces = [...group.children.filter((o) => o !== detail), ...detail.children];
    for (const o of pieces) o.visible = false;
    this.scene.add(group);
    this.details.push({ x: (ci + 0.5) * s, y: (cj + 0.5) * s, group: detail, all: group, key, hills: null });
    let fresh = 0;
    for (const o of pieces) {
      o.visible = true;
      if ((fresh += o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh) ? o.geometry.attributes.position.count : 300) > 30000) { fresh = 0; yield "picture"; }
    }
  }

  /** Bridges over ground that drops away: a level floor with a beam along its edges. */
  private bridges(list: [string, number[][], Plane][], group: THREE.Group) {
    const up = new THREE.Vector3(0, 1, 0), floors = new Map<string, Mesher>(), beam = new Mesher();
    for (const [kind, flat, plane] of list) {
      const lift = (x: number, y: number) => onPlane(plane, x, y);
      const m = floors.get(kind) ?? new Mesher(), rings = flat.map((r) => points(r));
      floors.set(kind, m);
      triangulate(rings.map((r) => r.map(([x, y]) => new THREE.Vector3(x, 0, -y))), up, (a, b, c) => { for (const p of [a, b, c]) p.y = lift(p.x, -p.z) + 0.02; m.tri(a, b, c, up, (p) => [p.x, p.z]); });
      for (const ring of rings) ring.forEach(([ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length], len = Math.hypot(bx - ax, by - ay);
        if (len < 0.05) return;
        for (const side of [1, -1]) {
          const nx = ((by - ay) / len) * side, ny = (-(bx - ax) / len) * side, x = (ax + bx) / 2 + nx * 0.6, y = (ay + by) / 2 + ny * 0.6;
          if (this.relief.span(x, y, 0) !== null || this.relief.bed(x, y) > lift(x, y) - 0.2) continue;
          const at = (px: number, py: number, h: number) => new THREE.Vector3(px + nx * 0.03, h + lift(px, py), -(py + ny * 0.03));
          beam.quad([at(ax, ay, -0.42), at(bx, by, -0.42), at(bx, by, 0.05), at(ax, ay, 0.05)], new THREE.Vector3(nx, 0, -ny), undefined, (p) => [p.x + p.z, p.y]);
        }
      });
    }
    for (const [kind, m] of floors) group.add(new THREE.Mesh(m.geometry(), this.mats.slope[kind] ?? this.mats.slope.paving));
    if (beam.pos.length) group.add(new THREE.Mesh(beam.geometry(), this.mats.quay));
  }

  /** Height of the ground at a place. */
  private ground(x: number, y: number) { return this.relief.height(x, y); }

  /** An outline with extra corners where the ground rises or falls in between; otherwise a long hedge would vanish into a slope. */
  private draped(ring: [number, number][]): [number, number][] {
    return ring.flatMap((a, i) => {
      const b = ring[(i + 1) % ring.length], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3), za = this.ground(...a), zb = this.ground(...b);
      const between = Array.from({ length: Math.max(0, n - 1) }, (_, k): [number, number] => [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n]);
      return between.some(([x, y], k) => Math.abs(this.ground(x, y) - za - ((zb - za) * (k + 1)) / n) > 0.12) ? [a, ...between] : [a];
    });
  }

  /** Hedges are clipped, see hedges.ts; other planting is a cluster of rounded bushes. */
  private *shrubs(list: any[][], group: THREE.Group, detail: THREE.Group, balls: [number, number, number, number][]): Generator<void> {
    const hedge = new Mesher(), up = new THREE.Vector3(0, 1, 0), twigs: number[][] = [];
    for (const [kind, cm, flat] of list as [string, number, number[][]][]) {
      yield;
      const h = cm / 100, outline = flat.map((r) => points(r)), rings = outline.map((r) => this.draped(r));
      if (kind === "hedge") {
        clipped(rings, h, (x, y) => this.ground(x, y), hedge, twigs);
        // By whole sides, or the gap where a path passes would end at the next corner.
        if (h > 0.6) for (const ring of outline) ring.forEach(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % ring.length]; if (Math.hypot(bx - ax, by - ay) > 0.3) this.obstacles.addOpen(ax, ay, bx, by); });
        continue;
      }
      const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, d = Math.max(...ys) - y0;
      const step = Math.max(0.7, h * 0.75, Math.sqrt((w * d) / 260));
      for (let i = 0; i * step <= w; i++) { yield; for (let j = 0; j * step <= d; j++) {
        const s = i * 7919 + j * 104729 + Math.round(x0 * 100), x = x0 + (i + rand(s) * 0.8) * step, y = y0 + (j + rand(s + 1) * 0.8) * step;
        if (insideRing([x, y], rings[0]) && !rings.slice(1).some((r) => insideRing([x, y], r))) {
          // No wider than the room up to the edge of the bed, or it would stick out over the path.
          let edge = 9;
          for (const r of rings) r.forEach(([ax, ay], k) => { const [bx, by] = r[(k + 1) % r.length], ex = bx - ax, ey = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey || 1))); edge = Math.min(edge, Math.hypot(x - ax - t * ex, y - ay - t * ey)); });
          balls.push([x, y, h * (0.75 + rand(s + 2) * 0.45), Math.min(step * (0.62 + rand(s + 3) * 0.25), Math.max(0.3, edge))]);
        }
      } }
    }
    if (hedge.pos.length) group.add(new THREE.Mesh(hedge.geometry(), this.mats.hedge));
    yield;
    if (twigs.length) detail.add(twigMesh(twigs, this.mats.twig));
    // Those of a front garden were measured one by one, and some lean over the path to the door next to it.
    balls = balls.filter(([x, y, , wide]) => !this.obstacles.nearPath(x, y, wide * 0.85 + 0.1));
    if (!balls.length) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    for (const [k, shape] of this.shapes.bush.entries()) {
      yield;
      const mine = balls.filter((_, i) => i % 3 === k);
      if (!mine.length) continue;
      const mesh = new THREE.InstancedMesh(shape, this.mats.bush, mine.length);
      mine.forEach(([x, y, h, r], i) => {
        const s = Math.round(x * 13 + y * 7);
        q.setFromAxisAngle(up, rand(s) * 6.28);
        mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, this.ground(x, y), -y), q, new THREE.Vector3(r * (0.85 + rand(s + 1) * 0.35), h * (0.85 + rand(s + 2) * 0.3), r)));
        // From fresh green to the brown and red of winter, by patch rather than bush by bush.
        const patch = rand(Math.round(x / 9) * 71 + Math.round(y / 9) * 37), light = 0.72 + rand(s + 5) * 0.42;
        c.setRGB(light * (patch > 0.75 ? 1.12 : 0.92), light * (patch > 0.75 ? 0.86 : 1), light * (patch > 0.75 ? 0.78 : 0.9));
        mesh.setColorAt(i, c);
      });
      detail.add(mesh);
      const leaves = new THREE.InstancedMesh(fringe, this.mats.leaf, mine.length);
      leaves.instanceMatrix = mesh.instanceMatrix; leaves.instanceColor = mesh.instanceColor;
      detail.add(leaves);
    }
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
      this.obstacles.addBox(c.map(([px, py]): [number, number] => [cx + px, cy + py]));
    }
  }

  /** A sign on two legs for a place that has no building of its own here. */
  private post(x: number, y: number, a: number, kind: string, name: string, signs: Sign[], group: THREE.Group) {
    const n = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)), u = new THREE.Vector3(-n.z, 0, n.x).negate(), z = this.ground(x, y), at = (s: number, h: number, o: number) => new THREE.Vector3(x, z + h, -y).addScaledVector(u, s).addScaledVector(n, o);
    const look = signLook(kind), w = Math.min(2.6, Math.max(1.4, name.length * 0.17)), legs = new Mesher(), dark = new THREE.Color("#33383d"), back = new THREE.Color(look.back);
    for (const [s0, s1, h0, h1, c] of [[-w / 2, -w / 2 + 0.08, 0, 2.3, dark], [w / 2 - 0.08, w / 2, 0, 2.3, dark], [-w / 2, w / 2, 1.5, 2.3, back]] as [number, number, number, number, THREE.Color][]) for (const side of [1, -1]) legs.quad([at(s0, h0, 0.04 * side), at(s1, h0, 0.04 * side), at(s1, h1, 0.04 * side), at(s0, h1, 0.04 * side)], n.clone().multiplyScalar(side), c);
    group.add(new THREE.Mesh(legs.geometry(), this.mats.frame));
    for (const side of [1, -1]) signs.push({ text: name || look.label, color: look.ink, back: look.back, normal: n.clone().multiplyScalar(side), corners: [[-1, 1.56], [1, 1.56], [1, 2.24], [-1, 2.24]].map(([s, h]) => at(s * side * (w / 2 - 0.05), h, 0.05 * side)) });
  }
  private readonly pitch = pitchMaterials();
  private readonly trees = new Map<string, THREE.BufferGeometry>();
  private tree(kind: TreeKind, variant: number) {
    const k = `${kind}${variant}`;
    if (!this.trees.has(k)) this.trees.set(k, winterTree(kind, variant));
    return this.trees.get(k)!;
  }

  /** One mesh with all the lettering of a chunk. */
  private boards(list: Sign[], group: THREE.Group) {
    if (!list.length) return;
    const { map, spots } = signTexture(list), m = new Mesher();
    list.forEach(({ corners, normal }, i) => { const [u0, v0, u1, v1] = spots[i], uv = new Map(corners.map((p, k) => [p, [k === 1 || k === 2 ? u1 : u0, k < 2 ? v0 : v1] as [number, number]])); m.quad(corners, normal, undefined, (p) => uv.get(p)!); });
    const board = new THREE.Mesh(m.geometry(), this.mode === "night" ? new THREE.MeshBasicMaterial({ map, color: "#cccccc" }) : new THREE.MeshLambertMaterial({ map }));
    board.userData.own = true;
    group.add(board);
  }

  private *props(props: Record<string, any[][]>, group: THREE.Group, near: THREE.Group): Generator<void> {
    const place = (list: any[][], geo: THREE.BufferGeometry, mat: THREE.Material, size = (_: any[]) => 1, order = 0, tint?: (p: any[]) => THREE.Color, wide = (_: any[]) => 1) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length), m = new THREE.Matrix4(), q = new THREE.Quaternion();
      list.forEach((p, i) => {
        const s = size(p), w = s * wide(p);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand(p[0] + p[1]) * Math.PI * 2);
        mesh.setMatrixAt(i, m.compose(new THREE.Vector3(p[0] / 100, this.ground(p[0] / 100, p[1] / 100), -p[1] / 100), q, new THREE.Vector3(w, s, w)));
        if (tint) mesh.setColorAt(i, tint(p));
      });
      mesh.renderOrder = order;
      group.add(mesh);
    };
    const { mats, shapes } = this, get = (k: string) => props[k] ?? [];
    const height = (p: any[]) => (p[2] || 7) * (0.8 + rand(p[0] * 3 + p[1]) * 0.2);
    const room = (p: any[]) => (p[4] ?? 100) / 100; // narrower next to a wall
    // Every kind of tree has its own way of growing, which shows best in winter.
    const bare = new Map<string, any[][]>(), seedOf = (p: any[]) => Math.round(p[0] * 7 + p[1] * 13);
    for (const p of get("tree")) if (!EVERGREEN.has(p[3])) { const k = `${treeKind(p[3] ?? "", p[2] || 7, seedOf(p))} ${Math.floor(rand(seedOf(p) + 1) * VARIANTS)}`; bare.set(k, [...(bare.get(k) ?? []), p]); }
    for (const [k, list] of bare) { const [kind, variant] = k.split(" "); place(list, this.tree(kind as TreeKind, Number(variant)), mats.bark, height, 0, (p) => barkTint(p[3] ?? "", kind as TreeKind, seedOf(p)), room); yield; }
    place(get("tree").filter((p) => EVERGREEN.has(p[3]) && p[3] !== "Pinus"), shapes.conifer, mats.needle, height, 0, undefined, room);
    place(get("tree").filter((p) => p[3] === "Pinus"), shapes.pine, mats.needle, height, 0, undefined, room);
    place(get("tree").filter((p) => EVERGREEN.has(p[3]) && p[3] !== "Pinus"), shapes.stem, mats.bark, height);
    place(get("tree").filter((p) => p[3] === "Pinus"), shapes.pinestem, mats.bark, height, 0, undefined, room);
    yield;
    const size = (p: any[]) => (p[2] ?? 500) / 500; // as tall as the city says, or five metres
    place(get("lamp"), shapes.pole, mats.metal, size);
    place(get("mast"), shapes.mast, mats.metal);
    place(get("lamp"), shapes.head, mats.bulb, size);
    if (this.mode === "night") {
      place(get("lamp"), shapes.pool, mats.pool, (p) => Math.sqrt(size(p)), -50);
      for (const p of get("lamp")) this.lamps.push(Object.assign(new THREE.Vector3(p[0] / 100, 4.8 * size(p) + this.ground(p[0] / 100, p[1] / 100), -p[1] / 100), { userKey: this.building }));
    }
    yield;
    // Street furniture faces the path it stands at.
    const kinds = new Map<string, any[][]>();
    for (const kind of [...FURNITURE, "toy"]) for (const p of get(kind)) { const m = kind === "toy" || p[3] ? p[3] : modelFor(kind, kind === "terrace" ? rand(Math.round(p[0] / 1400) * 7 + Math.round(p[1] / 1400) * 3) : rand(p[0] * 7 + p[1] * 3)); kinds.set(m, [...(kinds.get(m) ?? []), p]); }
    for (const [model, list] of kinds) {
      const mesh = new THREE.InstancedMesh(furniture(model)!, mats.object, list.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
      list.forEach(([x, y, deg], i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x / 100, this.ground(x / 100, y / 100), -y / 100), q.setFromAxisAngle(up, (((deg ?? 0) + 90) * Math.PI) / 180), one)));
      near.add(mesh);
      yield;
    }
    const posts: Sign[] = [];
    for (const [x, y, deg, kind, name] of get("place") as any[]) this.post(x / 100, y / 100, (deg * Math.PI) / 180, kind, name, posts, group);
    const roof = new Mesher();
    for (const [flat, cm, brand] of get("fuel") as [number[], number, string][]) fuel(points(flat) as [number, number][], cm / 100, brand, (x, y) => this.ground(x, y), roof, posts, (ax, ay, bx, by) => this.obstacles.add(ax, ay, bx, by));
    this.boards(posts, group);
    for (const [flat, cm] of get("canopy") as [number[], number][]) canopy(points(flat), cm / 100, (x, y) => this.ground(x, y), roof);
    if (roof.pos.length) group.add(new THREE.Mesh(roof.geometry(), mats.frame));
    place(get("sign"), shapes.signpole, mats.metal);
    place(get("corner"), shapes.corner, mats.metal);
    place(get("sign"), shapes.signface, mats.sign);
    place(get("play"), shapes.play, mats.wood);
    yield;
    const dashes = get("dash");
    if (dashes.length) {
      const mesh = new THREE.InstancedMesh(shapes.dash, mats.dash, dashes.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
      dashes.forEach(([x, y, deg], i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x / 100, this.ground(x / 100, y / 100), -y / 100), q.setFromAxisAngle(up, (deg * Math.PI) / 180), one)));
      mesh.renderOrder = -52;
      group.add(mesh);
    }
    const boards = new Mesher(), green = new Mesher(), bars = new Mesher(), brick = new Mesher(), screen = new Mesher(), up = new THREE.Vector3(0, 1, 0), ceiling = new Mesher();
    for (const p of get("pass") as unknown as Passage[]) {
      passage(p, (x, y) => this.ground(x, y), brick, ceiling, bars);
      for (const [[ax, ay], [bx, by]] of passageWalls(p)) this.obstacles.addOpen(ax, ay, bx, by);
    }
    const roofed = new Mesher(), lie = (x: number, y: number) => this.ground(x, y);
    for (const p of get("carport") as unknown as Carport[]) { carport(p, roofed, lie); const [[ax, ay], [bx, by]] = carportFence(p); this.obstacles.addOpen(ax, ay, bx, by); }
    for (const p of get("garage") as unknown as GarageDoor[]) garageDoor(p, roofed, lie);
    if (roofed.pos.length) { const o = new THREE.Mesh(roofed.geometry(), mats.object); o.castShadow = o.receiveShadow = true; group.add(o); }
    if (ceiling.pos.length) group.add(new THREE.Mesh(ceiling.geometry(), mats.frame));
    /** One upright face from a to b; `span` metres of it fill the picture once. */
    const face = (m: Mesher, [ax, ay]: number[], [bx, by]: number[], h: number, span: number, tall = span, flip = 1, color?: THREE.Color) => {
      const len = Math.hypot(bx - ax, by - ay), n = new THREE.Vector3((by - ay) * flip, 0, (bx - ax) * flip).normalize(), za = this.ground(ax, ay), zb = this.ground(bx, by);
      m.quad([new THREE.Vector3(ax, za - 0.1, -ay), new THREE.Vector3(bx, zb - 0.1, -by), new THREE.Vector3(bx, zb + h, -by), new THREE.Vector3(ax, za + h, -ay)], n, color,
        (p) => [Math.hypot(p.x - ax, p.z + ay) / len * Math.max(1, Math.round(len / span)), (p.y - (Math.hypot(p.x - ax, p.z + ay) / len * (zb - za) + za)) / tall]);
    };
    yield;
    // Nets behind a goal: a post every five metres with a cable along the top, above the fence that is there already.
    const net = new Mesher(), posts2 = new Mesher(), pole = new THREE.Color("#2e3a34");
    for (const [flat, cm] of get("net") as unknown as [number[], number][]) {
      const h = cm / 100, line = points(flat);
      for (let i = 0; i + 1 < line.length; i++) {
        const [ax, ay] = line[i], [bx, by] = line[i + 1], len = Math.hypot(bx - ax, by - ay); if (len < 0.3) continue;
        const n = Math.max(1, Math.round(len / 5)), at = (k: number) => [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n], ux = (bx - ax) / len, uy = (by - ay) / len;
        for (let k = 0; k <= n; k++) {
          const [x, y] = at(k), z = this.ground(x, y);
          if (k < n || i + 2 === line.length) for (const [px, py] of [[ux, uy], [-uy, ux]]) for (const s of [1, -1]) { const w = 0.045, v = (side: number, up: number) => new THREE.Vector3(x + px * w * s - py * w * side, z + up, -(y + py * w * s + px * w * side)); posts2.quad([v(-s, -0.1), v(s, -0.1), v(s, h), v(-s, h)], new THREE.Vector3(px * s, 0, -py * s), pole, () => [0, 0]); }
          if (k === n) continue;
          face(net, at(k), at(k + 1), h, 1, 1);
          const [qx, qy] = at(k + 1), zq = this.ground(qx, qy), top = (e: number[], ze: number, o: number) => new THREE.Vector3(e[0], ze + h + o, -e[1]);
          posts2.quad([top([x, y], z, -0.03), top([qx, qy], zq, -0.03), top([qx, qy], zq, 0.03), top([x, y], z, 0.03)], new THREE.Vector3(-uy, 0, -ux), pole, () => [0, 0]);
        }
      }
    }
    if (net.pos.length) { const m = new THREE.Mesh(net.geometry(), mats.net); m.renderOrder = 5; group.add(m); }
    if (posts2.pos.length) group.add(new THREE.Mesh(posts2.geometry(), mats.frame));
    for (const [kind, flat, cm] of get("fence")) {
      yield;
      const h = (cm ?? 110) / 100, line = points(flat);
      for (let i = 0; i + 1 < line.length; i++) {
        const [ax, ay] = line[i], [bx, by] = line[i + 1], len = Math.hypot(bx - ax, by - ay);
        if (len < 0.05) continue;
        if (kind === "hek") {
          // In short pieces, to follow the ground.
          const n = Math.max(1, Math.round(len / 6)), at = (k: number) => [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
          for (let k = 0; k < n; k++) face(bars, at(k), at(k + 1), h, 1, h);
        } else if (kind === "schutting" || kind === "haag") {
          // Boards, grey or brown from the weather, or something green that has grown as high.
          const m = kind === "haag" ? green : boards, tone = BOARDS[Math.abs(Math.round(ax * 7 + ay * 13)) % BOARDS.length], ox = (-(by - ay) / len) * (kind === "haag" ? 0.22 : 0.03), oy = ((bx - ax) / len) * (kind === "haag" ? 0.22 : 0.03), ring = [[ax + ox, ay + oy], [bx + ox, by + oy], [bx - ox, by - oy], [ax - ox, ay - oy]];
          ring.forEach((p, k) => face(m, p, ring[(k + 1) % 4], h, 2, 2, -1, kind === "haag" ? undefined : tone));
          m.quad(ring.map(([x, y]) => new THREE.Vector3(x, h + this.ground(x, y), -y)), up, kind === "haag" ? undefined : tone, (p) => [p.x / 2, p.z / 2]);
        } else if (kind === "geluidsscherm") face(screen, line[i], line[i + 1], h, 2);
        else {
          // Walls are drawn as a line but are a brick and a half thick.
          const ox = (-(by - ay) / len) * 0.11, oy = ((bx - ax) / len) * 0.11, ring = [[ax + ox, ay + oy], [bx + ox, by + oy], [bx - ox, by - oy], [ax - ox, ay - oy]];
          ring.forEach((p, k) => face(brick, p, ring[(k + 1) % 4], h, 2, 2, -1));
          brick.quad(ring.map(([x, y]) => new THREE.Vector3(x, h + this.ground(x, y), -y)), up, undefined, (p) => [p.x / 2, p.z / 2]);
        }
        if (h > 0.5) this.obstacles.addOpen(ax, ay, bx, by); // one steps over a kerb
      }
    }
    // The wall around a yard is built of what the house is built of.
    const yards = { brick: new Mesher(), plaster: new Mesher(), boards: new Mesher(), shingle: new Mesher(), timber: new Mesher() } as Record<Material, Mesher>;
    // The open gates in the fences: two leaves, swung inward.
    for (const [x0, y0, x1, y1, cm, wood] of get("gate") as unknown as [number, number, number, number, number, string?][]) {
      const [ax, ay, bx, by] = [x0, y0, x1, y1].map((v) => v / 100), len = Math.hypot(bx - ax, by - ay) || 1, h = (cm || 110) / 100, leaf = len / 2, ux = (bx - ax) / len, uy = (by - ay) / len;
      if (wood) {
        // A single door of boards, wide open.
        const tone = BOARDS[Math.abs(Math.round(ax * 7 + ay * 13)) % BOARDS.length], end = [ax + ux * len * 0.15 - uy * len * 0.97, ay + uy * len * 0.15 + ux * len * 0.97];
        for (const flip of [1, -1]) face(boards, [ax, ay], end, h, 2, 2, flip, tone);
        continue;
      }
      for (const [x, y, s] of [[ax, ay, 1], [bx, by, -1]]) face(bars, [x, y], [x + ux * s * leaf * 0.2 - uy * leaf * 0.97, y + uy * s * leaf * 0.2 + ux * leaf * 0.97], h, 1, h);
    }
    for (const [flat, cm, made] of get("wall") as unknown as [number[][], number, string?][]) {
      yield;
      const h = cm / 100, rings = flat.map((r) => points(r)), stone = made === "stone", like = stone ? null : this.homeAt(rings[0]), m = stone ? yards.plaster : like ? yards[like.material] : brick, c = stone ? new THREE.Color("#8f8f8a") : like?.color;
      for (const ring of rings) {
        const turn = Math.sign(ring.reduce((s, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return s + x * v - u * y; }, 0)) || 1;
        ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.02) return; face(m, p, q, h, 2, 2, ring === rings[0] ? turn : -turn, c); if (h > 0.5) this.obstacles.addOpen(p[0], p[1], q[0], q[1]); });
      }
      triangulate(rings.map((r) => r.map(([x, y]) => new THREE.Vector3(x, h + this.ground(x, y), -y))), up, (a, b, d) => m.tri(a, b, d, up, (p) => [p.x / 2, p.z / 2], c));
    }
    for (const [k, m] of Object.entries(yards)) if (m.pos.length) group.add(new THREE.Mesh(m.geometry(), mats.walls[k as Material]));
    for (const [m, mat] of [[boards, mats.walls.boards], [green, mats.hedge], [bars, mats.bars], [brick, mats.brickwall], [screen, mats.screen]] as const) if (m.pos.length) group.add(new THREE.Mesh(m.geometry(), mat));
  }

  /** What the house nearest to a garden wall looks like, if it is near enough to belong to it. */
  private homeAt(ring: [number, number][]) {
    const s = this.world.chunkSize, x = ring.reduce((t, p) => t + p[0], 0) / ring.length, y = ring.reduce((t, p) => t + p[1], 0) / ring.length, i = Math.floor(x / s), j = Math.floor(y / s);
    let best: Building | null = null, least = 15;
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const h of this.world.chunks[`${a},${b}`]?.buildings ?? []) {
      if (!h.n || Math.abs(h.o[0] / 100 - x) > 40 || Math.abs(h.o[1] / 100 - y) > 40) continue;
      for (let k = 0; k < h.v.length; k += 3) { const d = Math.hypot((h.o[0] + h.v[k]) / 100 - x, (h.o[1] + h.v[k + 1]) / 100 - y); if (d < least) { least = d; best = h; } }
    }
    return best && groundFloor(best, this.world);
  }

  /** Photos of real brick, paving and grass instead of the painted ones. */
  photos() { void photograph({ ...this.mats, base: this.base, car: this.cars.body }, this.mode === "night").catch(() => {}); }
  private base!: THREE.MeshLambertMaterial;

  /** Depth in brick and paving; a slow phone does without. */
  fine(on: boolean) {
    const all = [...Object.values(this.mats.walls), this.mats.roof, ...Object.values(this.mats.ground), ...Object.values(this.mats.slope)] as THREE.MeshLambertMaterial[];
    for (const m of all) if (m.userData.depth && Boolean(m.bumpMap) !== on) { m.bumpMap = on ? (m.userData.height ?? m.map) : null; m.needsUpdate = true; }
  }

  /** Sun shadows around the player; only worth it by day. */
  shadows(on: boolean, sharp = 2048) {
    this.sun.castShadow = on && this.mode === "day";
    if (this.sun.shadow.mapSize.x !== sharp) { this.sun.shadow.mapSize.set(sharp, sharp); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
  }

  dispose() {
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }

  /** Reflections need the renderer; call this once per frame. */
  reflect(dt: number, renderer: THREE.WebGLRenderer) {
    this.festive.time.value += dt;
    TIDE.value += dt;
    for (const { mirror, own } of this.mirrors) {
      // Wait until the surroundings exist, or the glass would show an empty field.
      if (this.settled) mirror.update(dt, renderer, own);
    }
  }

  /** Whether everything around the player stands. */
  settled = false;

  /** Move the few real lights to the street lamps closest to the player. */
  update(x: number, y: number) {
    // Whatever the haze hides completely need not be drawn. That is most of the map.
    const sight = (this.scene.fog as THREE.Fog).far + this.world.chunkSize * 0.75;
    this.release(x, y, sight + 500);
    let built = false;
    for (const d of this.details) {
      d.all.visible = Math.hypot(d.x - x, d.y - y) < sight;
      const away = Math.hypot(d.x - x, d.y - y);
      d.group.visible = away < this.detailRange;
      if (d.hills && away > this.detailRange + 150) {
        d.group.remove(d.hills);
        d.hills.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
        d.hills = null;
      } else if (!d.hills && !built && away < this.detailRange + 60 && this.relief.grid(d.key)) {
        built = true; // one at a time, to keep the picture moving
        d.hills = terrain(d.key, this.relief, this.world.chunkSize, this.world.chunks[d.key], this.world.groundOrder, this.mats.slope)!;
        for (const o of d.hills.children) { o.renderOrder = -55; o.matrixAutoUpdate = false; o.receiveShadow = true; }
        d.group.add(d.hills);
      }
    }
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
