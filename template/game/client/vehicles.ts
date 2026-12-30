import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Side = [number, number][];
const DARK = "#14171b", GLASS = "#1c242b", TRIM = "#3a3f45", FRONT = "#e9edf0", REAR = "#a01818";

/** Give a geometry one colour; white parts later take the paint of the car. */
function dye(g: THREE.BufferGeometry, color: string) {
  const plain = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = plain.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  plain.setAttribute("color", new THREE.BufferAttribute(a, 3));
  plain.deleteAttribute("uv");
  plain.computeVertexNormals();
  return plain;
}
const box = (l: number, h: number, w: number, x: number, y: number, z = 0) => new THREE.BoxGeometry(l, h, w).translate(x, y + h / 2, z);
/** Pull a side view out to a width; `narrow` pinches the upper part in, as car cabins are. */
function pull(side: Side, width: number, narrow = 0) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(side.map(([x, y]) => new THREE.Vector2(x, y))), { depth: width, bevelEnabled: false }).translate(0, 0, -width / 2);
  const p = g.attributes.position as THREE.BufferAttribute, ys = side.map((q) => q[1]), low = Math.min(...ys), high = Math.max(...ys);
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (1 - (narrow * (p.getY(i) - low)) / (high - low || 1)));
  return g;
}
const wheels = (r: number, axles: number[], track: number, width = 0.2) => axles.flatMap((x) => [1, -1].flatMap((s) => [
  dye(new THREE.CylinderGeometry(r, r, width, 14).rotateX(Math.PI / 2).translate(x, r, s * (track / 2 - width / 2)), DARK),
  dye(new THREE.CylinderGeometry(r * 0.6, r * 0.6, 0.02, 10).rotateX(Math.PI / 2).translate(x, r, s * (track / 2 + 0.005)), "#8d9398")]));

interface Build { length: number; width: number; belt: number; roof: number; nose: number; tail: number; cabin: [rear: number, roofRear: number, roofFront: number, front: number]; arch?: number; glassRoof?: boolean; panel?: boolean }

/** Cars point along +x with their middle at the origin. */
function car(b: Build) {
  const h = b.length / 2, r = 0.31, [c0, c1, c2, c3] = b.cabin, axles = [h - 0.72, -h + 0.7], arch = b.arch ?? 0;
  const body: Side = [[-h + 0.06, 0.3], [-h, 0.45], [-h, b.tail - 0.1], [-h + 0.1, b.tail], [Math.min(c0, -h + 0.12), b.belt], [c3, b.belt], [h - 0.35, b.nose], [h - 0.04, b.nose - 0.16], [h, 0.45], [h - 0.06, 0.3]];
  const cabin: Side = arch ? [[c0, b.belt - 0.02], [(c0 + c1) / 2, b.belt + (b.roof - b.belt) * 0.62], [c1, b.roof - arch], [(c1 + c2) / 2, b.roof], [c2, b.roof - arch * 0.7], [c3, b.belt - 0.02]]
    : [[c0, b.belt - 0.02], [c1, b.roof - 0.05], [c2, b.roof - 0.05], [c3, b.belt - 0.02]];
  const parts = [dye(pull(body, b.width), "#fff"), ...wheels(r, axles, b.width + 0.02), dye(box(b.length - 0.5, 0.16, b.width - 0.1, 0, 0.18), DARK), dye(box(0.03, 0.12, b.width * 0.7, h + 0.005, 0.34), TRIM), dye(box(0.03, 0.12, b.width * 0.7, -h - 0.005, 0.36), TRIM)];
  const glass = pull(cabin, b.width - 0.1, 0.16);
  if (b.panel) {
    // A van: closed sides, dark glass only at the front.
    parts.push(dye(pull(cabin, b.width - 0.04, 0.08), "#fff"));
    parts.push(dye(pull([[c2 - 0.75, b.belt + 0.04], [c2 - 0.7, b.roof - 0.22], [c2 + 0.02, b.roof - 0.22], [c3 - 0.12, b.belt + 0.04]], b.width - 0.02, 0.05), GLASS));
    parts.push(dye(pull([[c2 + 0.06, b.roof - 0.12], [c2 + 0.12, b.roof - 0.12], [c3 + 0.04, b.belt + 0.02], [c3 - 0.03, b.belt + 0.02]], b.width - 0.24, 0.1), GLASS));
  } else {
    parts.push(dye(glass, GLASS));
    if (!b.glassRoof) parts.push(dye(box(c2 - c1 + 0.1, 0.05, (b.width - 0.1) * 0.85, (c1 + c2) / 2, b.roof - 0.055), "#fff"));
    // Pillars between the side windows.
    for (const s of [1, -1]) parts.push(dye(new THREE.BoxGeometry(0.07, b.roof - b.belt - 0.06, 0.03).rotateX(-s * 0.21).translate((c1 + c2) / 2 + 0.12, (b.roof + b.belt) / 2 - 0.02, s * (b.width / 2 - 0.088)), arch ? DARK : "#fff"));
  }
  for (const s of [1, -1]) parts.push(dye(box(0.12, 0.1, 0.16, c3 - 0.32, b.belt - 0.02, s * (b.width / 2 + 0.06)), "#fff"));
  const y = b.nose - 0.2, slim = arch ? 0.07 : 0.12;
  const front = [1, -1].map((s) => box(0.14, slim, 0.36, h - 0.07, y, s * (b.width / 2 - 0.24))), rear = [1, -1].map((s) => box(0.08, arch ? 0.09 : 0.17, 0.3, -h + 0.02, b.tail - 0.24, s * (b.width / 2 - 0.19)));
  return finish(parts, front, rear);
}
function finish(parts: THREE.BufferGeometry[], front: THREE.BufferGeometry[], rear: THREE.BufferGeometry[]) {
  const whole = mergeGeometries(parts)!;
  return { whole, front: mergeGeometries(front)!, rear: mergeGeometries(rear)!, parked: mergeGeometries([whole, ...front.map((g) => dye(g, FRONT)), ...rear.map((g) => dye(g, REAR))])! };
}

const pal = (list: string[]) => list.map((c) => new THREE.Color(c));
const COMMON = pal(["#1d1f22", "#24282d", "#5a5e63", "#8b9094", "#c9ccce", "#eceded", "#1f2f4d", "#34506e", "#6b7178"]);

/** The mix on a Dutch street: mostly small cars. `share` is how often each appears. */
export const CARS = [
  { ...car({ length: 3.55, width: 1.62, belt: 0.92, roof: 1.47, nose: 0.86, tail: 0.94, cabin: [-1.68, -1.42, 0.02, 0.82] }), share: 0.3, length: 3.55, colors: [...COMMON, ...pal(["#a3222a", "#d9b23a", "#7fb1c9", "#c8d6c0"])] },
  { ...car({ length: 3.85, width: 1.7, belt: 0.92, roof: 1.44, nose: 0.82, tail: 0.96, cabin: [-1.82, -1.45, 0.02, 0.9] }), share: 0.22, length: 3.85, colors: [...COMMON, ...pal(["#8d1f25", "#27408a"])] },
  { ...car({ length: 3.98, width: 1.76, belt: 1.02, roof: 1.6, nose: 0.96, tail: 1.05, cabin: [-1.88, -1.58, 0.08, 0.92] }), share: 0.19, length: 3.98, colors: [...COMMON, ...pal(["#3a4a3f", "#7a2f26"])] },
  { ...car({ length: 4.2, width: 1.72, belt: 0.9, roof: 1.42, nose: 0.8, tail: 0.94, cabin: [-1.98, -1.72, 0.06, 0.92] }), share: 0.1, length: 4.2, colors: COMMON },
  { ...car({ length: 4.2, width: 1.8, belt: 1.12, roof: 1.86, nose: 1.02, tail: 1.12, cabin: [-2.04, -1.98, 0.95, 1.5], panel: true }), share: 0.05, length: 4.2, colors: pal(["#eceded", "#eceded", "#e0a81e", "#5a5e63", "#1f2f4d"]) },
  // Electric cars with one long roof line, a glass roof and a closed nose, like the Teslas seen all over the area.
  { ...car({ length: 4.1, width: 1.76, belt: 0.88, roof: 1.42, nose: 0.74, tail: 0.94, cabin: [-1.86, -0.95, 0.12, 1.12], arch: 0.07, glassRoof: true }), share: 0.09, length: 4.1, colors: pal(["#f2f3f3", "#f2f3f3", "#14161a", "#5d6267", "#1f3f7a", "#a3151d"]) },
  { ...car({ length: 4.12, width: 1.8, belt: 0.96, roof: 1.58, nose: 0.84, tail: 1.04, cabin: [-1.92, -1.2, 0.12, 1.14], arch: 0.08, glassRoof: true }), share: 0.05, length: 4.12, colors: pal(["#f2f3f3", "#14161a", "#5d6267", "#1f3f7a", "#a3151d"]) },
];
/** Pick a car from a random number between 0 and 1. */
export function pickCar(random: number): number {
  for (let i = 0; i < CARS.length; i++) if ((random -= CARS[i].share) <= 0) return i;
  return 0;
}

export const BUS = finish([
  dye(box(12, 0.75, 2.5, 0, 0.3), "#fff"), dye(box(12, 0.35, 2.5, 0, 2.7), "#fff"), dye(box(11.9, 1.7, 2.44, 0, 1.03), GLASS),
  ...[-5.2, -2.6, 0, 2.6, 4.9].map((x) => dye(box(0.12, 1.7, 2.47, x, 1.03), "#fff")), ...wheels(0.48, [4, -3.4], 2.5, 0.3), dye(box(0.02, 0.3, 1.8, 6.01, 2.72), "#ffb020"),
], [box(0.06, 0.18, 0.35, 6, 0.6, 0.95), box(0.06, 0.18, 0.35, 6, 0.6, -0.95)], [box(0.06, 0.3, 0.25, -6, 0.7, 1.05), box(0.06, 0.3, 0.25, -6, 0.7, -1.05)]);

const merge = (g: THREE.BufferGeometry[]) => mergeGeometries(g)!;
const limb = (r: number, len: number, x: number, y: number, z: number, lean = 0) => new THREE.CapsuleGeometry(r, len, 2, 6).rotateZ(lean).translate(x, y, z).toNonIndexed();
const ringAt = (x: number) => new THREE.TorusGeometry(0.33, 0.025, 4, 14).translate(x, 0.35, 0).toNonIndexed();

export const PEOPLE = {
  /** Coat in the person's colour; legs are separate so they can swing. */
  coat: merge([limb(0.19, 0.42, 0, 1.15, 0), limb(0.06, 0.45, 0, 1.12, 0.25), limb(0.06, 0.45, 0, 1.12, -0.25)]),
  head: merge([new THREE.SphereGeometry(0.115, 10, 8).translate(0.01, 1.6, 0).toNonIndexed()]),
  leg: limb(0.075, 0.62, 0, -0.4, 0),
  /** Yellow safety vest worn over the coat. */
  vest: merge([new THREE.CapsuleGeometry(0.21, 0.36, 2, 10).translate(0, 1.16, 0).toNonIndexed()]),
  /** Reflecting bands, on vests and on runners. */
  bands: merge([1.02, 1.24].map((y) => new THREE.CylinderGeometry(0.222, 0.222, 0.055, 12, 1, true).translate(0, y, 0).toNonIndexed())),
  /** Head torch of a runner. */
  torch: new THREE.SphereGeometry(0.035, 6, 5).translate(0.125, 1.66, 0).toNonIndexed(),
  /** A dog a little ahead, with the lead back to the hand. */
  dog: merge([limb(0.115, 0.38, 0.95, 0.42, -0.35, Math.PI / 2), limb(0.05, 0.1, 1.24, 0.54, -0.35, -0.7), new THREE.SphereGeometry(0.095, 8, 6).scale(1.35, 0.95, 0.9).translate(1.33, 0.62, -0.35).toNonIndexed(),
    ...[0.76, 1.14].flatMap((x) => [-0.42, -0.28].map((z) => limb(0.028, 0.24, x, 0.17, z))), limb(0.022, 0.22, 0.68, 0.56, -0.35, 0.8), limb(0.02, 0.05, 1.29, 0.73, -0.4), limb(0.02, 0.05, 1.29, 0.73, -0.3)]),
  lead: merge([new THREE.CylinderGeometry(0.008, 0.008, 1.06, 4).rotateZ(1.19).rotateY(0.08).translate(0.73, 0.77, -0.31).toNonIndexed()]),
  collar: merge([new THREE.TorusGeometry(0.07, 0.017, 5, 10).rotateY(Math.PI / 2).rotateZ(-0.7).translate(1.24, 0.54, -0.35).toNonIndexed()]),
  bike: merge([ringAt(0.52), ringAt(-0.52), limb(0.02, 0.75, 0.05, 0.62, 0, 1.35), limb(0.02, 0.5, -0.2, 0.55, 0, 0.35), limb(0.02, 0.55, 0.45, 0.68, 0, 0.25), limb(0.02, 0.45, 0.42, 1.0, 0, 0).rotateX(0)]),
};

export const COAT_COLORS = ["#2b2f38", "#34466a", "#6a443c", "#56603f", "#8a333a", "#a59c8e", "#2a4552", "#c4943f", "#c9c4ba", "#4f7a6a", "#7a5a86"].map((c) => new THREE.Color(c));

export const DOG_COLORS = ["#3a2c22", "#1d1b1b", "#b08a5a", "#e6e0d4", "#7a5236"].map((c) => new THREE.Color(c));
export const SPORT_COLORS = ["#e2542a", "#2f8fd6", "#d63a72", "#3fb56a", "#30343c"].map((c) => new THREE.Color(c));

export const vehicleMaterials = (night: boolean, around: THREE.Texture | null = null) => ({
  body: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: night ? "#1a2030" : "#5a636c", ...(around ? { envMap: around, combine: THREE.MixOperation, reflectivity: night ? 0.1 : 0.2 } : {}) }),
  paint: new THREE.MeshLambertMaterial({ color: "#fff" }),
  dark: new THREE.MeshLambertMaterial({ color: "#171a1e" }),
  front: new THREE.MeshBasicMaterial({ color: night ? "#fff6df" : "#e8ecee" }), rear: new THREE.MeshBasicMaterial({ color: night ? "#ff2a22" : "#8a1c1c" }),
  vest: new THREE.MeshLambertMaterial({ color: "#e4ee2e", ...(night ? { emissive: "#6a7010" } : {}) }),
  bands: new THREE.MeshLambertMaterial({ color: "#dfe4e8", side: THREE.DoubleSide, ...(night ? { emissive: "#8e959c" } : {}) }),
  torch: new THREE.MeshBasicMaterial({ color: night ? "#ffffff" : "#777d84" }), collar: new THREE.MeshBasicMaterial({ color: night ? "#5dff7a" : "#b3202a" }),
  // Brighter by night than the light allows, keeping their colours; pitch-dark figures would be invisible.
  coat: new THREE.MeshLambertMaterial({ color: new THREE.Color().setScalar(night ? 2.6 : 1) }),
  skin: new THREE.MeshLambertMaterial({ color: new THREE.Color("#c99a7a").multiplyScalar(night ? 2 : 1) }),
  trousers: new THREE.MeshLambertMaterial({ color: new THREE.Color("#2b2f3a").multiplyScalar(night ? 1.8 : 1) }),
});
