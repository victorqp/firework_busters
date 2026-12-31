import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** A shape in one colour; the colours travel with the corners, so a whole object is drawn in one go. */
function part(g: THREE.BufferGeometry, color: string) {
  const p = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = p.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  p.setAttribute("color", new THREE.BufferAttribute(a, 3));
  p.deleteAttribute("uv");
  return p;
}
/** Boxes stand on y; x is sideways and z is forwards, towards the path. */
const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, turn = 0) => part(new THREE.BoxGeometry(w, h, d).rotateY(turn).translate(x, y + h / 2, z), color);
const rod = (r: number, h: number, x: number, y: number, z: number, color: string, top = r, sides = 7) => part(new THREE.CylinderGeometry(top, r, h, sides).translate(x, y + h / 2, z), color);
const blob = (r: number, x: number, y: number, z: number, color: string, flat = 1) => part(new THREE.IcosahedronGeometry(r, 1).scale(1, flat, 1).translate(x, y, z), color);
const wheel = (x: number, y: number, z: number, r = 0.33) => part(new THREE.TorusGeometry(r, 0.022, 4, 14).translate(x, y, z), "#20242a");
const bar = (x0: number, y0: number, x1: number, y1: number, z: number, color: string, r = 0.02) => part(new THREE.CylinderGeometry(r, r, Math.hypot(x1 - x0, y1 - y0), 5).rotateZ(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2).translate((x0 + x1) / 2, (y0 + y1) / 2, z), color);
const WOOD = "#8a6a4a", STEEL = "#6d747a", DARK = "#33383d", STONE = "#a7a299", GREEN = "#35503f";
const bicycle = (z: number, color: string) => [wheel(-0.52, 0.34, z), wheel(0.52, 0.34, z), bar(-0.52, 0.34, -0.1, 0.34, z, color), bar(-0.1, 0.34, 0.38, 0.8, z, color), bar(-0.1, 0.34, -0.25, 0.86, z, color), bar(-0.25, 0.76, 0.38, 0.84, z, color), bar(0.52, 0.34, 0.36, 1.02, z, color), box(0.24, 0.05, 0.13, -0.27, 0.88, z, DARK), box(0.06, 0.04, 0.5, 0.35, 1.02, z, DARK)];

const MODELS: Record<string, () => THREE.BufferGeometry[]> = {
  bench: () => [box(1.7, 0.06, 0.13, 0, 0.42, 0.16, WOOD), box(1.7, 0.06, 0.13, 0, 0.42, 0, WOOD), box(1.7, 0.06, 0.13, 0, 0.42, -0.16, WOOD), box(1.7, 0.12, 0.05, 0, 0.62, -0.25, WOOD), box(1.7, 0.12, 0.05, 0, 0.79, -0.28, WOOD), ...[-0.7, 0.7].flatMap((x) => [box(0.06, 0.42, 0.42, x, 0, 0, DARK), box(0.05, 0.5, 0.05, x, 0.42, -0.24, DARK)])],
  picnic: () => [box(1.8, 0.06, 0.8, 0, 0.72, 0, WOOD), ...[-0.72, 0.72].map((z) => box(1.8, 0.05, 0.28, 0, 0.44, z, WOOD)), ...[-0.65, 0.65].flatMap((x) => [box(0.09, 0.72, 0.09, x, 0, 0.24, WOOD), box(0.09, 0.72, 0.09, x, 0, -0.24, WOOD), box(0.08, 0.08, 1.6, x, 0.38, 0, WOOD)])],
  // Square planter with evergreen and winter flowers.
  planter: () => [box(1.3, 0.55, 1.3, 0, 0, 0, STONE), box(1.38, 0.07, 1.38, 0, 0.55, 0, "#8d8880"), box(1.16, 0.05, 1.16, 0, 0.6, 0, "#3b2c20"), blob(0.42, 0, 0.98, 0, "#3f6a3a"), ...[[-0.36, -0.34, "#c93a55"], [0.38, -0.3, "#f0e6ee"], [-0.34, 0.36, "#e8b13a"], [0.35, 0.38, "#8c4fb8"], [0, 0.46, "#c93a55"], [0.02, -0.46, "#e8b13a"]].flatMap(([x, z, c]) => [blob(0.17, x as number, 0.72, z as number, "#4d7a40", 0.8), blob(0.09, x as number, 0.86, z as number, c as string), blob(0.07, (x as number) + 0.11, 0.82, (z as number) + 0.05, c as string)])],
  rack: () => [-1, 0, 1].flatMap((k) => [bar(-0.32, 0, -0.32, 0.78, k * 0.75, STEEL, 0.025), bar(0.32, 0, 0.32, 0.78, k * 0.75, STEEL, 0.025), bar(-0.32, 0.78, 0.32, 0.78, k * 0.75, STEEL, 0.025)]),
  rackfull: () => [...MODELS.rack(), ...bicycle(-0.62, "#2f5f9a"), ...bicycle(0.13, "#24282c"), ...bicycle(0.88, "#9a2f2f")],
  bin: () => [rod(0.23, 0.92, 0, 0.06, 0, GREEN, 0.25, 10), rod(0.27, 0.07, 0, 0.98, 0, DARK, 0.25, 10), box(0.26, 0.13, 0.05, 0, 0.74, 0.23, "#14181a"), rod(0.05, 0.08, 0, 0, 0, DARK)],
  // Street containers for glass and paper, with only the top above ground.
  containers: () => [-0.85, 0.85].flatMap((x, i) => [box(1.5, 0.08, 1.5, x, 0, 0, STEEL), box(0.72, 1.15, 0.72, x, 0.08, 0, i ? "#3f6f9a" : "#4a7a52"), box(0.78, 0.08, 0.78, x, 1.23, 0, DARK), rod(0.13, 0.05, x, 0.8, 0.36, "#14181a", 0.13, 10)]),
  shelter: () => [box(3.9, 0.08, 1.5, 0, 2.35, 0, DARK), box(3.8, 0.02, 1.4, 0, 2.33, 0, "#f4efdc"), ...[-1.85, 1.85].flatMap((x) => [box(0.07, 2.35, 0.07, x, 0, 0.6, DARK), box(0.07, 2.35, 0.07, x, 0, -0.66, DARK)]), box(3.6, 1.7, 0.03, 0, 0.45, -0.66, "#8fa9b6"), box(0.04, 1.75, 1.1, -1.85, 0.4, 0, "#e9c84a"), box(2.2, 0.05, 0.34, -0.3, 0.46, -0.4, "#c9ccce"), box(0.05, 0.46, 0.3, -1.2, 0, -0.4, DARK), box(0.05, 0.46, 0.3, 0.6, 0, -0.4, DARK)],
  signpost: () => [rod(0.05, 3, 0, 0, 0, STEEL), box(1.15, 0.2, 0.04, 0.52, 2.72, 0, "#f4f4f2"), box(1.05, 0.2, 0.04, -0.47, 2.46, 0, "#f4f4f2"), box(0.12, 0.2, 0.045, 1.06, 2.72, 0, "#c22f2a"), box(0.12, 0.2, 0.045, -0.96, 2.46, 0, "#c22f2a"), box(1.0, 0.2, 0.04, 0, 2.2, 0.1, "#f4f4f2", 1.2)],
  board: () => [box(0.07, 2, 0.07, -0.55, 0, 0, DARK), box(0.07, 2, 0.07, 0.55, 0, 0, DARK), box(1.2, 0.95, 0.06, 0, 1.0, 0, "#2f5f4a"), box(1.06, 0.8, 0.02, 0, 1.07, 0.04, "#dfe6d6"), box(0.5, 0.42, 0.01, -0.22, 1.36, 0.055, "#7fa86a"), box(0.34, 0.05, 0.01, 0.28, 1.66, 0.055, "#55605a"), box(0.34, 0.05, 0.01, 0.28, 1.54, 0.055, "#55605a"), box(0.34, 0.05, 0.01, 0.28, 1.42, 0.055, "#55605a")],
  billboard: () => [box(0.12, 0.75, 0.12, 0, 0, 0, DARK), box(1.36, 1.95, 0.2, 0, 0.72, 0, DARK), box(1.2, 1.76, 0.02, 0, 0.82, 0.11, "#f2e3b8"), box(1.2, 0.62, 0.02, 0, 0.82, 0.115, "#b8423a"), blob(0.3, 0, 1.95, 0.12, "#e9a23a", 1)],
  column: () => [rod(0.62, 2.7, 0, 0.12, 0, "#d9d2c0", 0.62, 14), rod(0.72, 0.14, 0, 0, 0, GREEN, 0.72, 14), rod(0.74, 0.2, 0, 2.8, 0, GREEN, 0.7, 14), rod(0.45, 0.3, 0, 3, 0, GREEN, 0.05, 14), ...[0, 1, 2, 3].map((i) => box(0.6, 0.9, 0.02, Math.sin(i * 1.57) * 0.63, 0.7 + (i % 2) * 0.6, Math.cos(i * 1.57) * 0.63, ["#b8423a", "#3f6f9a", "#e9b13a", "#4a7a52"][i], i * 1.57))],
  postbox: () => [box(0.6, 0.95, 0.42, 0, 0.42, 0, "#e2632a"), box(0.62, 0.06, 0.44, 0, 1.37, 0, "#b84a1a"), box(0.42, 0.05, 0.03, 0, 1.12, 0.21, "#1c1c1c"), box(0.14, 0.42, 0.14, 0, 0, 0, DARK)],
  machine: () => [box(0.42, 1.5, 0.32, 0, 0, 0, "#3a5f8a"), box(0.3, 0.24, 0.02, 0, 1.12, 0.165, "#cfe6e0"), box(0.3, 0.12, 0.02, 0, 0.86, 0.165, "#d5d9dc"), box(0.44, 0.06, 0.34, 0, 1.5, 0, "#e9ecef")],
  art: () => [box(1, 0.5, 1, 0, 0, 0, STONE), part(new THREE.TorusKnotGeometry(0.42, 0.11, 60, 7, 2, 3).translate(0, 1.35, 0), "#7a5a34")],
  monument: () => [box(1.8, 0.2, 1.8, 0, 0, 0, STONE), box(1.2, 0.25, 1.2, 0, 0.2, 0, STONE), part(new THREE.CylinderGeometry(0.16, 0.36, 2.9, 4).rotateY(Math.PI / 4).translate(0, 1.9, 0), "#8f8a80"), box(0.44, 0.34, 0.03, 0, 0.85, 0.26, "#4c4236")],
  fountain: () => [rod(1.7, 0.5, 0, 0, 0, STONE, 1.7, 18), rod(1.52, 0.04, 0, 0.48, 0, "#5f93ad", 1.52, 18), rod(0.2, 1.3, 0, 0.3, 0, STONE, 0.13, 10), rod(0.2, 0.14, 0, 1.55, 0, STONE, 0.72, 14), blob(0.24, 0, 1.86, 0, "#cfe6f0", 1.5)],
  flagpole: () => [rod(0.07, 7.5, 0, 0, 0, "#e8eaec", 0.035, 8), blob(0.08, 0, 7.55, 0, "#d9a93a"), box(1.3, 0.28, 0.02, 0.68, 6.95, 0, "#ae1c28"), box(1.3, 0.28, 0.02, 0.68, 6.67, 0, "#f5f5f5"), box(1.3, 0.28, 0.02, 0.68, 6.39, 0, "#21468b")],
  barrier: () => [box(0.32, 1, 0.32, -1.7, 0, 0, "#e9b13a"), ...[0, 1, 2, 3, 4, 5].map((i) => box(0.56, 0.1, 0.06, -1.25 + i * 0.56, 0.9, 0, i % 2 ? "#f4f4f2" : "#c22f2a"))],
  bitt: () => [rod(0.16, 0.42, 0, 0, 0, DARK, 0.13, 10), rod(0.2, 0.1, 0, 0.42, 0, DARK, 0.2, 10)],
  pillar: () => [rod(0.09, 1.0, 0, 0, 0, "#4a3a34", 0.07, 8), rod(0.075, 0.09, 0, 0.8, 0, "#e8e8e4", 0.075, 8), blob(0.08, 0, 1.03, 0, "#4a3a34")],
  // Playgrounds: every spot gets one of these.
  swing: () => [...[-1.5, 1.5].flatMap((x) => [bar(x, 0, x, 2.3, -0.7, WOOD, 0.05), bar(x, 0, x, 2.3, 0.7, WOOD, 0.05), box(0.1, 0.1, 1.5, x, 2.25, 0, WOOD)]), box(3.1, 0.1, 0.1, 0, 2.3, 0, WOOD), ...[-0.7, 0.7].flatMap((x) => [bar(x - 0.2, 0.55, x - 0.2, 2.3, 0, STEEL, 0.012), bar(x + 0.2, 0.55, x + 0.2, 2.3, 0, STEEL, 0.012), box(0.5, 0.05, 0.2, x, 0.5, 0, "#c22f2a")])],
  slide: () => [part(new THREE.BoxGeometry(0.6, 0.05, 2.9).rotateX(-0.62).translate(0, 0.95, 0.75), "#e9b13a"), part(new THREE.BoxGeometry(0.05, 0.22, 2.9).rotateX(-0.62).translate(-0.3, 1.04, 0.75), "#c22f2a"), part(new THREE.BoxGeometry(0.05, 0.22, 2.9).rotateX(-0.62).translate(0.3, 1.04, 0.75), "#c22f2a"), box(0.9, 0.08, 0.9, 0, 1.75, -0.85, WOOD), ...[-0.42, 0.42].flatMap((x) => [box(0.09, 2.7, 0.09, x, 0, -1.25, WOOD), box(0.09, 2.7, 0.09, x, 0, -0.45, WOOD)]), box(1.1, 0.07, 1.1, 0, 2.7, -0.85, "#3f6f9a"), ...[0.35, 0.75, 1.15, 1.5].map((y) => box(0.8, 0.05, 0.05, 0, y, -1.3, STEEL))],
  climb: () => [...[0, 1, 2, 3].flatMap((i) => { const a = i * 1.571 + 0.785; return [part(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6).rotateZ(Math.cos(a) * 0.5).rotateX(-Math.sin(a) * 0.5).translate(Math.cos(a) * 0.62, 1.05, Math.sin(a) * 0.62), "#3f6f9a")]; }), ...[0.5, 1, 1.5].map((y, i) => part(new THREE.TorusGeometry(1.12 - i * 0.33, 0.03, 4, 4).rotateX(Math.PI / 2).rotateY(Math.PI / 4).translate(0, y, 0), "#c22f2a"))],
  rocker: () => [part(new THREE.TorusGeometry(0.15, 0.03, 5, 12).rotateX(Math.PI / 2).translate(0, 0.12, 0), STEEL), rod(0.1, 0.35, 0, 0.1, 0, STEEL), blob(0.3, 0, 0.62, 0, "#4a9a5a", 0.7), blob(0.17, 0.32, 0.86, 0, "#4a9a5a"), box(0.05, 0.05, 0.42, 0.24, 0.95, 0, "#e9b13a"), box(0.2, 0.06, 0.24, -0.12, 0.82, 0, "#e9b13a")],
  signal: () => [rod(0.06, 3.1, 0, 0, 0, STEEL), box(0.3, 0.92, 0.22, 0, 2.3, 0.08, "#14181a"), blob(0.09, 0, 3.06, 0.19, "#ff3b2f"), blob(0.09, 0, 2.77, 0.19, "#4a3a12"), blob(0.09, 0, 2.48, 0.19, "#143a1c"), box(0.17, 0.42, 0.14, 0, 1.15, 0.05, "#e9c84a")],
  cabinet: () => [box(0.95, 1.25, 0.42, 0, 0.05, 0, "#5b6a60"), box(1, 0.05, 0.47, 0, 1.3, 0, "#46534b"), box(0.02, 1.1, 0.01, 0, 0.12, 0.215, "#3c4741"), box(1, 0.05, 0.47, 0, 0, 0, "#3c4741")],
};
const SWAP: Record<string, string[]> = { play: ["swing", "slide", "climb", "rocker"], bikerack: ["rackfull", "rack", "rackfull"] };
/** Kinds of things the map may hold; the check complains about any other. */
export const FURNITURE = [...Object.keys(MODELS), ...Object.keys(SWAP)];
/** Which model a thing gets; the same place always the same one. */
export const modelFor = (kind: string, luck: number) => SWAP[kind]?.[Math.floor(luck * SWAP[kind].length)] ?? kind;
const made = new Map<string, THREE.BufferGeometry>();
export function furniture(model: string): THREE.BufferGeometry | null {
  if (!made.has(model)) { const make = MODELS[model]; if (!make) return null; made.set(model, mergeGeometries(make())!); }
  return made.get(model)!;
}
