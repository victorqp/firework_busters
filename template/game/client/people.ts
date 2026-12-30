import * as THREE from "three";
import { CONFIG } from "../shared/config.ts";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const list = (c: string[]) => c.map((x) => new THREE.Color(x));
export const COATS = list(["#2b2f38", "#34466a", "#6a443c", "#56603f", "#8a333a", "#a59c8e", "#2a4552", "#c4943f", "#c9c4ba", "#4f7a6a", "#7a5a86", "#3f4a5a"]);
export const SPORT = list(["#e2542a", "#2f8fd6", "#d63a72", "#3fb56a", "#30343c"]);
export const DOGS = list(["#5a4030", "#2a2625", "#c49a62", "#ece6da", "#8a5a3a", "#6f6a66"]);
const SKINS = list(["#f0c4a0", "#e3ae86", "#c88d62", "#9a6440", "#6a422a"]), HAIR = list(["#2a1d16", "#4a3222", "#7a5230", "#b98a4a", "#8a8682", "#141213", "#a0492a"]);
const TROUSERS = list(["#2b3040", "#3a3f4a", "#4a4136", "#1f2228", "#37506e", "#5a5248"]), HATS = list(["#b3202a", "#2f4a7a", "#e8e2d4", "#3a5a44", "#d99a2a", "#2a2c32"]);

/** One colour per part, multiplied by the colour of the wearer; white takes it over completely. */
function dye(g: THREE.BufferGeometry, color = "#ffffff") {
  const p = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = p.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  p.setAttribute("color", new THREE.BufferAttribute(a, 3));
  p.deleteAttribute("uv");
  return p;
}
const join = (...g: THREE.BufferGeometry[]) => mergeGeometries(g)!;
const ball = (rx: number, ry: number, rz: number, x: number, y: number, z: number, detail = 10) => new THREE.SphereGeometry(1, detail, Math.round(detail * 0.75)).scale(rx, ry, rz).translate(x, y, z);
/** A limb hanging down from its joint at the origin. */
function limb(top: number, end: number, len: number) {
  const profile = [[0, -len - end * 0.8], [end * 0.8, -len - end * 0.35], [end, -len + end * 0.3], [(top + end) / 2 * 1.04, -len / 2], [top, -top * 0.2], [top * 0.75, top * 0.55], [0, top * 0.85]];
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 9);
}
/** Turned body, flattened from front to back. People look along +x. */
const turned = (profile: [number, number][], flat: number) => new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), 14).scale(flat, 1, 1);

const PARTS = {
  jacket: join(dye(turned([[0, 0.79], [0.176, 0.79], [0.184, 0.87], [0.164, 1.03], [0.172, 1.16], [0.192, 1.29], [0.185, 1.37], [0.12, 1.435], [0.066, 1.46], [0.07, 1.505], [0.055, 1.51]], 0.76)),
    dye(new THREE.BoxGeometry(0.008, 0.52, 0.012).translate(0.133, 1.12, 0), "#5a5a5a")),
  upper: dye(limb(0.058, 0.047, 0.27)),
  fore: join(dye(limb(0.048, 0.038, 0.23)), dye(ball(0.034, 0.05, 0.026, 0.006, -0.285, 0, 8), "#3a3634")),
  thigh: dye(limb(0.088, 0.06, 0.41)),
  shin: join(dye(limb(0.061, 0.043, 0.37)), dye(ball(0.115, 0.05, 0.05, 0.05, -0.425, 0, 10), "#33302e"), dye(new THREE.BoxGeometry(0.21, 0.02, 0.085).translate(0.05, -0.462, 0), "#8a8682")),
  head: join(dye(new THREE.CylinderGeometry(0.045, 0.052, 0.1, 9).translate(0, 1.51, 0)), dye(ball(0.092, 0.118, 0.08, 0.012, 1.645, 0, 14)), dye(ball(0.075, 0.06, 0.062, 0.022, 1.575, 0, 10)), dye(ball(0.02, 0.018, 0.012, 0.108, 1.63, 0, 6)),
    ...[1, -1].flatMap((s) => [dye(ball(0.016, 0.026, 0.01, 0, 1.64, s * 0.081, 6)), dye(ball(0.007, 0.01, 0.009, 0.094, 1.663, s * 0.03, 6), "#1c1614"), dye(new THREE.BoxGeometry(0.008, 0.006, 0.026).translate(0.093, 1.685, s * 0.031), "#5a4030")]), dye(new THREE.BoxGeometry(0.008, 0.006, 0.034).translate(0.094, 1.59, 0), "#a8605a")),
  hair: dye(new THREE.SphereGeometry(1, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.103, 0.118, 0.092).rotateZ(0.42).translate(0, 1.662, 0)),
  long: join(dye(new THREE.SphereGeometry(1, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(0.104, 0.12, 0.094).rotateZ(0.4).translate(0, 1.662, 0)), dye(ball(0.055, 0.15, 0.092, -0.062, 1.56, 0, 10))),
  hat: join(dye(new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.107, 0.125, 0.097).rotateZ(0.14).translate(0, 1.672, 0)), dye(new THREE.TorusGeometry(0.098, 0.017, 6, 16).rotateX(Math.PI / 2).scale(1.05, 1, 0.94).rotateZ(0.14).translate(0.002, 1.68, 0), "#d8d8d8"), dye(ball(0.03, 0.03, 0.03, -0.018, 1.805, 0, 8), "#f4f4f4")),
  vest: dye(turned([[0.186, 0.93], [0.174, 1.03], [0.182, 1.16], [0.203, 1.29], [0.196, 1.375], [0.13, 1.435]], 0.79)),
  bands: join(...[1.0, 1.2].map((y) => dye(new THREE.CylinderGeometry(y > 1.1 ? 0.2 : 0.186, y > 1.1 ? 0.196 : 0.186, 0.045, 16, 1, true).scale(0.81, 1, 1.01).translate(0, y, 0)))),
  safety: dye(turned([[0.186, 0.93], [0.174, 1.03], [0.182, 1.16], [0.203, 1.29], [0.196, 1.375], [0.13, 1.435]], 0.79)),
  // Peaked cap with a badge, a chequered band and a blue light on the shoulder.
  cap: join(dye(new THREE.CylinderGeometry(0.128, 0.104, 0.055, 16).scale(1.05, 1, 0.95).rotateZ(-0.08).translate(0, 1.79, 0)), dye(new THREE.CylinderGeometry(0.104, 0.106, 0.05, 16).scale(1.03, 1, 0.94).translate(0, 1.742, 0), "#f4f4f4"), dye(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 14, 1, false, 0, Math.PI).scale(1.1, 1, 1.15).rotateZ(-0.25).translate(0.085, 1.712, 0), "#20242c"), dye(ball(0.012, 0.02, 0.018, 0.118, 1.775, 0, 8), "#ffe08a")),
  checks: join(...Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2; return dye(new THREE.BoxGeometry(0.01, 0.05, 0.04).translate(0.207, 0, 0).rotateY(a).scale(0.81, 1, 1.01).translate(0, i % 2 ? 1.075 : 1.125, 0)); })),
  light: dye(ball(0.034, 0.036, 0.034, 0, 1.475, 0.15, 8)),
  rucksack: join(dye(ball(0.105, 0.2, 0.135, -0.2, 1.2, 0, 12)), dye(ball(0.06, 0.09, 0.1, -0.29, 1.12, 0, 10), "#d0d0d0"), ...[1, -1].map((s) => dye(new THREE.TorusGeometry(0.15, 0.014, 5, 12, Math.PI).rotateY(Math.PI).scale(1.05, 1.2, 1).translate(-0.02, 1.24, s * 0.105), "#b0b0b0"))),
  rocket: join(dye(new THREE.CylinderGeometry(0.036, 0.036, 0.24, 10).rotateZ(0.12).translate(-0.225, 1.52, 0.03), "#ff3b2f"), dye(new THREE.ConeGeometry(0.05, 0.11, 10).rotateZ(0.12).translate(-0.246, 1.69, 0.03), "#ffd24f"), dye(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 9).rotateZ(-0.05).translate(-0.215, 1.46, -0.055), "#3f8cff"), dye(new THREE.ConeGeometry(0.042, 0.09, 9).rotateZ(-0.05).translate(-0.208, 1.6, -0.055), "#ffffff")),
  torch: dye(ball(0.018, 0.018, 0.024, 0.11, 1.715, 0, 8)),
  bike: join(...[0.52, -0.52].flatMap((x) => [dye(new THREE.TorusGeometry(0.33, 0.02, 5, 22).translate(x, 0.35, 0)), ...[0, 1, 2, 3].map((i) => dye(new THREE.CylinderGeometry(0.003, 0.003, 0.64, 3).rotateZ((i * Math.PI) / 4).translate(x, 0.35, 0), "#c8ccd0"))]),
    ...([[-0.52, 0.35, -0.12, 0.34], [-0.12, 0.34, 0.4, 0.78], [-0.12, 0.34, -0.26, 0.86], [-0.26, 0.76, 0.38, 0.86], [-0.52, 0.35, -0.26, 0.76], [0.52, 0.35, 0.36, 1.02]] as const).map(([ax, ay, bx, by]) => dye(new THREE.CylinderGeometry(0.016, 0.016, Math.hypot(bx - ax, by - ay), 6).rotateZ(Math.atan2(by - ay, bx - ax) - Math.PI / 2).translate((ax + bx) / 2, (ay + by) / 2, 0), "#e8e8e8")),
    dye(new THREE.CylinderGeometry(0.013, 0.013, 0.52, 6).rotateX(Math.PI / 2).translate(0.34, 1.05, 0), "#b8bcc0"), dye(ball(0.13, 0.03, 0.07, -0.28, 0.9, 0, 8), "#2a2624"), dye(new THREE.BoxGeometry(0.34, 0.02, 0.12).translate(-0.56, 0.74, 0), "#4a4e52")),
  dog: join(dye(ball(0.17, 0.135, 0.105, 0.13, 0.43, 0, 12)), dye(ball(0.19, 0.11, 0.092, -0.08, 0.43, 0, 12)), dye(ball(0.105, 0.115, 0.09, -0.21, 0.42, 0, 10)), dye(new THREE.CylinderGeometry(0.058, 0.085, 0.2, 9).rotateZ(-0.7).translate(0.28, 0.545, 0)),
    dye(ball(0.088, 0.08, 0.074, 0.375, 0.65, 0, 12)), dye(ball(0.075, 0.042, 0.042, 0.46, 0.625, 0, 10), "#e6dcd2"), dye(ball(0.017, 0.015, 0.02, 0.528, 0.638, 0, 6), "#171313"),
    ...[1, -1].flatMap((s) => [dye(ball(0.03, 0.062, 0.013, 0.335, 0.655, s * 0.076, 8), "#b8aca4"), dye(ball(0.009, 0.011, 0.009, 0.44, 0.672, s * 0.038, 6), "#171313")]),
    ...[0, 1, 2, 3].map((i) => dye(ball(0.045, 0.02 - i * 0.002, 0.02 - i * 0.002, -0.32 - i * 0.045, 0.47 + i * i * 0.016 + i * 0.03, 0, 6)))),
  paw: join(dye(limb(0.04, 0.024, 0.3)), dye(ball(0.036, 0.02, 0.026, 0.014, -0.335, 0, 7), "#d8cec4")),
  collar: dye(new THREE.TorusGeometry(0.072, 0.014, 6, 14).rotateY(Math.PI / 2).rotateZ(-0.7).translate(0.3, 0.57, 0)),
  lead: dye(new THREE.CylinderGeometry(0.006, 0.006, 1, 4).rotateZ(-Math.PI / 2).translate(0.5, 0, 0)),
};
type Part = keyof typeof PARTS;
const TWICE: Part[] = ["upper", "fore", "thigh", "shin"];

export type Look = "walk" | "run" | "dog" | "vest" | "patrol";
export interface Pose {
  x: number; y: number; z: number; /** Direction they face, 0 is east. */ heading: number;
  speed: number; phase: number; /** Number that decides about hair, skin and clothes. */ seed: number; coat: THREE.Color; look: Look; bike: boolean; crouch: boolean; /** Carries fireworks in a rucksack. */ pack?: boolean;
}
const PACK = new THREE.Color("#3a4a3a");
const pick = (from: THREE.Color[], seed: number, k: number) => from[Math.floor(Math.abs(Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453) % 1 * from.length)];
const chance = (seed: number, k: number) => Math.abs(Math.sin(seed * 39.346 + k * 11.135) * 24634.6345) % 1;

/** Draws a crowd: call begin, add everybody, then end. */
export class People {
  private readonly mesh = {} as Record<Part, THREE.InstancedMesh>;
  private readonly count = {} as Record<Part, number>;
  private readonly base = new THREE.Matrix4();
  private readonly body = new THREE.Matrix4();
  private readonly m = new THREE.Matrix4();
  private readonly t = new THREE.Matrix4();
  private readonly white = new THREE.Color("#ffffff");

  constructor(scene: THREE.Scene, private max: number, night: boolean) {
    // Brighter by night than the light allows, or nobody would be seen.
    const cloth = new THREE.MeshLambertMaterial({ vertexColors: true, color: new THREE.Color().setScalar(night ? 2.4 : 1) }), glow = (c: string) => new THREE.MeshBasicMaterial({ color: c });
    const special: Partial<Record<Part, THREE.Material>> = {
      vest: new THREE.MeshLambertMaterial({ color: "#e4ee2e", side: THREE.DoubleSide, ...(night ? { emissive: "#6a7010" } : {}) }),
      bands: new THREE.MeshLambertMaterial({ color: "#dfe4e8", side: THREE.DoubleSide, ...(night ? { emissive: "#9aa2a8" } : {}) }),
      safety: new THREE.MeshLambertMaterial({ color: "#f07a22", side: THREE.DoubleSide, ...(night ? { emissive: "#6a2c08" } : {}) }),
      checks: glow("#2456d8"), light: glow("#3f7dff"), rocket: new THREE.MeshLambertMaterial({ vertexColors: true, ...(night ? { emissive: "#5a4038" } : {}) }),
      torch: glow(night ? "#ffffff" : "#777d84"), collar: glow(night ? "#5dff7a" : "#b3202a"), lead: new THREE.MeshLambertMaterial({ color: "#3a3230" }),
    };
    for (const part of Object.keys(PARTS) as Part[]) {
      const mesh = new THREE.InstancedMesh(PARTS[part], special[part] ?? cloth, max * (part === "paw" ? 4 : TWICE.includes(part) ? 2 : 1));
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.count = 0;
      scene.add(mesh);
      this.mesh[part] = mesh;
    }
    this.begin();
  }

  begin() { for (const p of Object.keys(PARTS) as Part[]) this.count[p] = 0; }
  end() {
    for (const p of Object.keys(PARTS) as Part[]) {
      const mesh = this.mesh[p];
      mesh.count = this.count[p];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private put(part: Part, m: THREE.Matrix4, color = this.white) {
    const i = this.count[part]++;
    this.mesh[part].setMatrixAt(i, m);
    this.mesh[part].setColorAt(i, color);
  }
  /** this.m = from, moved to a joint and turned forwards by an angle. */
  private joint(from: THREE.Matrix4, x: number, y: number, z: number, angle: number) {
    return this.m.copy(from).multiply(this.t.makeRotationZ(angle).setPosition(x, y, z)).clone();
  }

  add(p: Pose) {
    if (this.count.jacket >= this.max) return;
    const { seed, phase } = p, moving = Math.min(1, p.speed / 1.2), run = !p.bike && p.speed > CONFIG.disguiseMaxSpeed ? 1 : 0, tall = 0.93 + chance(seed, 1) * 0.13;
    const drop = p.crouch ? -0.4 : p.bike ? 0.12 : -Math.abs(Math.sin(phase)) * (run ? 0.05 : 0.02) * moving, lean = p.crouch ? 0.5 : p.bike ? 0.28 : run ? 0.2 : 0.03;
    this.base.makeRotationY(p.heading).scale(new THREE.Vector3(tall, tall, tall)).setPosition(p.x, p.z, -p.y);
    this.body.copy(this.base).multiply(this.t.makeRotationZ(-lean).setPosition(0, 0.9 + drop, 0)).multiply(this.t.makeTranslation(0, -0.9, 0));
    this.put("jacket", this.body, p.coat);
    this.put("head", this.body, pick(SKINS, seed, 2));
    const top = p.look === "run" ? 0.9 : chance(seed, 3), patrol = p.look === "patrol";
    if (patrol) { this.put("cap", this.body, p.coat); this.put(chance(seed, 5) < 0.45 ? "long" : "hair", this.body, pick(HAIR, seed, 6)); }
    else if (top < 0.42) this.put("hat", this.body, pick(HATS, seed, 4)); else this.put(chance(seed, 5) < 0.45 ? "long" : "hair", this.body, pick(HAIR, seed, 6));
    if (patrol) {
      this.put("vest", this.body);
      this.put("checks", this.body);
      if (Math.sin(performance.now() / 160 + seed) > 0) this.put("light", this.body); // blinks
    }
    if (p.pack) { this.put("rucksack", this.body, PACK); this.put("rocket", this.body); }
    if (p.look === "vest") this.put("safety", this.body);
    if (p.look === "vest" || patrol || p.look === "run") this.put("bands", this.body);
    if (p.look === "run") this.put("torch", this.body);
    const trousers = pick(TROUSERS, seed, 7);
    for (const s of [1, -1]) {
      const a = phase + (s > 0 ? 0 : Math.PI), swing = Math.sin(a), forward = Math.max(0, Math.cos(a));
      const hip = p.bike ? 1.12 + 0.36 * swing : p.crouch ? (s > 0 ? 1.65 : 0.35) : swing * (run ? 0.72 : 0.42) * moving + run * 0.18;
      const knee = p.bike ? 1.28 + 0.42 * Math.sin(a + 0.7) : p.crouch ? (s > 0 ? 1.75 : 1.85) : 0.08 + forward * (run ? 1.45 : 0.75) * moving + run * 0.25;
      const thigh = this.joint(this.base, 0, 0.89 + drop, s * 0.082, hip);
      this.put("thigh", thigh, trousers);
      this.put("shin", this.joint(thigh, 0, -0.42, 0, -knee), trousers);
      // Arms swing against the legs; one hand holds the lead of the dog.
      const lead = p.look === "dog" && s < 0, shoulder = p.bike ? 0.95 : p.crouch ? 0.9 : lead ? 0.3 : -swing * (run ? 0.75 : 0.36) * moving, elbow = p.bike ? 0.35 : p.crouch ? 0.7 : run ? 1.5 : lead ? 0.75 : 0.22;
      const upper = this.joint(this.body, 0, 1.36, s * 0.205, shoulder);
      this.put("upper", upper, p.coat);
      this.put("fore", this.joint(upper, 0, -0.275, 0, elbow), p.coat);
    }
    if (p.bike) this.put("bike", this.base, pick(COATS, seed, 8));
    if (p.look === "dog") this.dog(seed, phase, moving, tall);
  }

  private dog(seed: number, phase: number, moving: number, tall: number) {
    // It trots ahead on the left, with quicker steps than its owner.
    const size = 0.72 + chance(seed, 9) * 0.42, color = pick(DOGS, seed, 10), step = phase * 1.9, ahead = 1.05 + Math.sin(phase * 0.13) * 0.12;
    const at = this.base.clone().multiply(this.t.makeScale(size / tall, size / tall, size / tall).setPosition(ahead, Math.abs(Math.sin(step)) * 0.012, -0.42));
    this.put("dog", at, color);
    this.put("collar", at);
    for (const [x, z, k] of [[0.17, 0.062, 0], [0.17, -0.062, Math.PI], [-0.2, 0.06, Math.PI], [-0.2, -0.06, 0]] as const) this.put("paw", this.joint(at, x, 0.36, z, Math.sin(step + k) * 0.5 * moving), color);
    const hand = new THREE.Vector3(0.36, 1.0, -0.205).applyMatrix4(this.base), neck = new THREE.Vector3(0.28, 0.6, 0).applyMatrix4(at), way = neck.clone().sub(hand), len = way.length();
    this.m.compose(hand, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), way.normalize()), new THREE.Vector3(len, 1, 1));
    this.put("lead", this.m);
  }
}
