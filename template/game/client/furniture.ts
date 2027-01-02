import * as THREE from "three";
import { bike, type BikeKind } from "./bikes.ts";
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
const bar = (x0: number, y0: number, x1: number, y1: number, z: number, color: string, r = 0.02) => part(new THREE.CylinderGeometry(r, r, Math.hypot(x1 - x0, y1 - y0), 5).rotateZ(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2).translate((x0 + x1) / 2, (y0 + y1) / 2, z), color);
const WOOD = "#8a6a4a", STEEL = "#6d747a", DARK = "#33383d", STONE = "#a7a299", GREEN = "#35503f";
const bicycle = (z: number, color: string, kind: BikeKind = "city") => bike(kind).map(([g, c]) => part(g.translate(0, 0, z), c ?? color));

const terrace = (cloth: string | null) => [rod(0.38, 0.035, 0, 0.72, 0, "#5b4636", 0.38, 12), rod(0.03, 0.72, 0, 0, 0, DARK), rod(0.22, 0.03, 0, 0, 0, DARK, 0.2, 10),
  ...[0, 1, 2, 3].flatMap((i) => { const a = i * 1.571 + 0.5, x = Math.cos(a) * 0.68, z = Math.sin(a) * 0.68, t = -a; return [box(0.4, 0.04, 0.4, x, 0.44, z, "#8d6b4a", t), box(0.05, 0.42, 0.4, x + Math.cos(a) * 0.2, 0.46, z + Math.sin(a) * 0.2, "#8d6b4a", t), rod(0.018, 0.44, x + Math.cos(a + 0.6) * 0.2, 0, z + Math.sin(a + 0.6) * 0.2, DARK), rod(0.018, 0.44, x + Math.cos(a - 0.6) * 0.2, 0, z + Math.sin(a - 0.6) * 0.2, DARK), rod(0.018, 0.44, x - Math.cos(a) * 0.17, 0, z - Math.sin(a) * 0.17, DARK)]; }),
  ...(cloth ? [rod(0.025, 2.5, 0, 0, 0, "#6d5a45"), part(new THREE.ConeGeometry(1.35, 0.46, 8, 1).translate(0, 2.42, 0), cloth), rod(1.36, 0.14, 0, 2.06, 0, cloth, 1.36, 8)] : [])];

/** Wooden slats on two legs of dark steel, with a back. */
const slats = (wood: string) => [...[0.17, 0.06, -0.05, -0.16].map((z) => box(1.8, 0.045, 0.085, 0, 0.44, z, wood)), ...[0.56, 0.67, 0.78].map((y) => box(1.8, 0.085, 0.035, 0, y, -0.235, wood)),
  ...[-0.72, 0.72].flatMap((x) => [box(0.05, 0.44, 0.05, x, 0, 0.16, DARK), box(0.05, 0.88, 0.05, x, 0, -0.19, DARK), box(0.05, 0.04, 0.4, x, 0.4, 0, DARK)])];

const MODELS: Record<string, () => THREE.BufferGeometry[]> = {
  bench: () => slats("#8f7d68"),
  // The same bench with dark slats, one of heavy beams without a back and one of concrete.
  benchdark: () => slats("#54423a"),
  benchbeam: () => [...[-0.19, -0.065, 0.06, 0.185].map((z) => box(1.9, 0.09, 0.105, 0, 0.37, z, "#a08c70")), ...[-0.7, 0.7].flatMap((x) => [box(0.06, 0.37, 0.06, x, 0, -0.17, DARK), box(0.06, 0.37, 0.06, x, 0, 0.17, DARK), box(0.06, 0.05, 0.44, x, 0.32, 0, DARK)])],
  benchstone: () => [box(2, 0.12, 0.5, 0, 0.36, 0, "#b3afa6"), box(0.3, 0.36, 0.42, -0.7, 0, 0, "#a29e95"), box(0.3, 0.36, 0.42, 0.7, 0, 0, "#a29e95")],
  picnic: () => [box(1.8, 0.06, 0.8, 0, 0.72, 0, WOOD), ...[-0.72, 0.72].map((z) => box(1.8, 0.05, 0.28, 0, 0.44, z, WOOD)), ...[-0.65, 0.65].flatMap((x) => [box(0.09, 0.72, 0.09, x, 0, 0.24, WOOD), box(0.09, 0.72, 0.09, x, 0, -0.24, WOOD), box(0.08, 0.08, 1.6, x, 0.38, 0, WOOD)])],
  // Square planter with evergreen and winter flowers.
  planter: () => [box(1.3, 0.55, 1.3, 0, 0, 0, STONE), box(1.38, 0.07, 1.38, 0, 0.55, 0, "#8d8880"), box(1.16, 0.05, 1.16, 0, 0.6, 0, "#3b2c20"), blob(0.42, 0, 0.98, 0, "#3f6a3a"), ...[[-0.36, -0.34, "#c93a55"], [0.38, -0.3, "#f0e6ee"], [-0.34, 0.36, "#e8b13a"], [0.35, 0.38, "#8c4fb8"], [0, 0.46, "#c93a55"], [0.02, -0.46, "#e8b13a"]].flatMap(([x, z, c]) => [blob(0.17, x as number, 0.72, z as number, "#4d7a40", 0.8), blob(0.09, x as number, 0.86, z as number, c as string), blob(0.07, (x as number) + 0.11, 0.82, (z as number) + 0.05, c as string)])],
  rack: () => [-1, 0, 1].flatMap((k) => [bar(-0.32, 0, -0.32, 0.78, k * 0.75, STEEL, 0.025), bar(0.32, 0, 0.32, 0.78, k * 0.75, STEEL, 0.025), bar(-0.32, 0.78, 0.32, 0.78, k * 0.75, STEEL, 0.025)]),
  rackfull: () => [...MODELS.rack(), ...bicycle(-0.62, "#1d1f22"), ...bicycle(0.13, "#3a4a5e", "crate"), ...bicycle(0.88, "#23262a")],
  rackfull2: () => [...MODELS.rack(), ...bicycle(-0.62, "#5c6268", "electric"), ...bicycle(0.13, "#1d1f22"), ...bicycle(0.88, "#6a2f35")],
  rackfull3: () => [...MODELS.rack(), ...bicycle(-0.62, "#1d1f22", "crate"), ...bicycle(0.88, "#2b2e33", "electric")],
  rackfat: () => [...MODELS.rack(), ...bicycle(-0.62, "#1a1c1f", "fat"), ...bicycle(0.13, "#1d1f22"), ...bicycle(0.88, "#2f4a42", "crate")],
  rackcargo: () => [...MODELS.rack(), ...bicycle(-0.62, "#23262a"), ...bicycle(1.25, "#1f2226", "cargo")],
  bin: () => [rod(0.23, 0.92, 0, 0.06, 0, GREEN, 0.25, 10), rod(0.27, 0.07, 0, 0.98, 0, DARK, 0.25, 10), box(0.26, 0.13, 0.05, 0, 0.74, 0.23, "#14181a"), rod(0.05, 0.08, 0, 0, 0, DARK)],
  bingrey: () => [rod(0.23, 0.92, 0, 0.06, 0, "#7b8083", 0.25, 10), rod(0.27, 0.07, 0, 0.98, 0, DARK, 0.25, 10), box(0.26, 0.13, 0.05, 0, 0.74, 0.23, "#14181a"), rod(0.05, 0.08, 0, 0, 0, DARK)],
  // A narrow dark box that hangs in a frame of steel tube.
  binframe: () => [box(0.36, 0.72, 0.3, 0, 0.24, 0, "#24282a"), box(0.3, 0.1, 0.02, 0, 0.8, 0.155, "#0e1011"), box(0.38, 0.05, 0.32, 0, 0.96, 0, "#3b4144"), ...[-0.23, 0.23].map((x) => bar(x, 0, x, 1.06, 0, "#9aa0a3", 0.022)), bar(-0.23, 1.06, 0.23, 1.06, 0, "#9aa0a3", 0.022)],
  // Street containers for glass and paper, with only the top above ground.
  containers: () => [-0.85, 0.85].flatMap((x, i) => [box(1.5, 0.08, 1.5, x, 0, 0, STEEL), box(0.72, 1.15, 0.72, x, 0.08, 0, i ? "#3f6f9a" : "#4a7a52"), box(0.78, 0.08, 0.78, x, 1.23, 0, DARK), rod(0.13, 0.05, x, 0.8, 0.36, "#14181a", 0.13, 10)]),
  shelter: () => [box(3.9, 0.08, 1.5, 0, 2.35, 0, DARK), box(3.8, 0.02, 1.4, 0, 2.33, 0, "#f4efdc"), ...[-1.85, 1.85].flatMap((x) => [box(0.07, 2.35, 0.07, x, 0, 0.6, DARK), box(0.07, 2.35, 0.07, x, 0, -0.66, DARK)]), box(3.6, 1.7, 0.03, 0, 0.45, -0.66, "#8fa9b6"), box(0.04, 1.75, 1.1, -1.85, 0.4, 0, "#e9c84a"), box(2.2, 0.05, 0.34, -0.3, 0.46, -0.4, "#c9ccce"), box(0.05, 0.46, 0.3, -1.2, 0, -0.4, DARK), box(0.05, 0.46, 0.3, 0.6, 0, -0.4, DARK)],
  // A table with four chairs, under a parasol.
  terrace0: () => terrace("#8c2b22"), terrace1: () => terrace("#efe6d2"), terrace2: () => terrace("#33553f"), terrace3: () => terrace("#24282d"), terraceopen: () => terrace(null),
  signpost: () => [rod(0.05, 3, 0, 0, 0, STEEL), box(1.15, 0.2, 0.04, 0.52, 2.72, 0, "#f4f4f2"), box(1.05, 0.2, 0.04, -0.47, 2.46, 0, "#f4f4f2"), box(0.12, 0.2, 0.045, 1.06, 2.72, 0, "#c22f2a"), box(0.12, 0.2, 0.045, -0.96, 2.46, 0, "#c22f2a"), box(1.0, 0.2, 0.04, 0, 2.2, 0.1, "#f4f4f2", 1.2)],
  board: () => [box(0.07, 2, 0.07, -0.55, 0, 0, DARK), box(0.07, 2, 0.07, 0.55, 0, 0, DARK), box(1.2, 0.95, 0.06, 0, 1.0, 0, "#2f5f4a"), box(1.06, 0.8, 0.02, 0, 1.07, 0.04, "#dfe6d6"), box(0.5, 0.42, 0.01, -0.22, 1.36, 0.055, "#7fa86a"), box(0.34, 0.05, 0.01, 0.28, 1.66, 0.055, "#55605a"), box(0.34, 0.05, 0.01, 0.28, 1.54, 0.055, "#55605a"), box(0.34, 0.05, 0.01, 0.28, 1.42, 0.055, "#55605a")],
  billboard: () => [box(0.12, 0.75, 0.12, 0, 0, 0, DARK), box(1.36, 1.95, 0.2, 0, 0.72, 0, DARK), box(1.2, 1.76, 0.02, 0, 0.82, 0.11, "#f2e3b8"), box(1.2, 0.62, 0.02, 0, 0.82, 0.115, "#b8423a"), blob(0.3, 0, 1.95, 0.12, "#e9a23a", 1)],
  column: () => [rod(0.62, 2.7, 0, 0.12, 0, "#d9d2c0", 0.62, 14), rod(0.72, 0.14, 0, 0, 0, GREEN, 0.72, 14), rod(0.74, 0.2, 0, 2.8, 0, GREEN, 0.7, 14), rod(0.45, 0.3, 0, 3, 0, GREEN, 0.05, 14), ...[0, 1, 2, 3].map((i) => box(0.6, 0.9, 0.02, Math.sin(i * 1.57) * 0.63, 0.7 + (i % 2) * 0.6, Math.cos(i * 1.57) * 0.63, ["#b8423a", "#3f6f9a", "#e9b13a", "#4a7a52"][i], i * 1.57))],
  postbox: () => [box(0.6, 0.95, 0.42, 0, 0.42, 0, "#e2632a"), box(0.62, 0.06, 0.44, 0, 1.37, 0, "#b84a1a"), box(0.42, 0.05, 0.03, 0, 1.12, 0.21, "#1c1c1c"), box(0.14, 0.42, 0.14, 0, 0, 0, DARK)],
  machine: () => [box(0.42, 1.5, 0.32, 0, 0, 0, "#3a5f8a"), box(0.3, 0.24, 0.02, 0, 1.12, 0.165, "#cfe6e0"), box(0.3, 0.12, 0.02, 0, 0.86, 0.165, "#d5d9dc"), box(0.44, 0.06, 0.34, 0, 1.5, 0, "#e9ecef")],
  art: () => [box(1, 0.5, 1, 0, 0, 0, STONE), part(new THREE.TorusKnotGeometry(0.42, 0.11, 60, 7, 2, 3).translate(0, 1.15, 0), "#7a5a34")],
  monument: () => [box(1.8, 0.2, 1.8, 0, 0, 0, STONE), box(1.2, 0.25, 1.2, 0, 0.2, 0, STONE), part(new THREE.CylinderGeometry(0.16, 0.36, 2.9, 4).rotateY(Math.PI / 4).translate(0, 1.9, 0), "#8f8a80"), box(0.44, 0.34, 0.03, 0, 0.85, 0.26, "#4c4236")],
  fountain: () => [rod(1.7, 0.5, 0, 0, 0, STONE, 1.7, 18), rod(1.52, 0.04, 0, 0.48, 0, "#5f93ad", 1.52, 18), rod(0.2, 1.3, 0, 0.3, 0, STONE, 0.13, 10), rod(0.2, 0.14, 0, 1.55, 0, STONE, 0.72, 14), blob(0.24, 0, 1.86, 0, "#cfe6f0", 1.5)],
  flagpole: () => [rod(0.07, 7.5, 0, 0, 0, "#e8eaec", 0.035, 8), blob(0.08, 0, 7.55, 0, "#d9a93a"), box(1.3, 0.28, 0.02, 0.68, 6.95, 0, "#ae1c28"), box(1.3, 0.28, 0.02, 0.68, 6.67, 0, "#f5f5f5"), box(1.3, 0.28, 0.02, 0.68, 6.39, 0, "#21468b")],
  barrier: () => [box(0.32, 1, 0.32, -1.7, 0, 0, "#e9b13a"), ...[0, 1, 2, 3, 4, 5].map((i) => box(0.56, 0.1, 0.06, -1.25 + i * 0.56, 0.9, 0, i % 2 ? "#f4f4f2" : "#c22f2a"))],
  bitt: () => [rod(0.16, 0.42, 0, 0, 0, DARK, 0.13, 10), rod(0.2, 0.1, 0, 0.42, 0, DARK, 0.2, 10)],
  pillar: () => [rod(0.09, 1.0, 0, 0, 0, "#4a3a34", 0.07, 8), rod(0.075, 0.09, 0, 0.8, 0, "#e8e8e4", 0.075, 8), blob(0.08, 0, 1.03, 0, "#4a3a34")],
  // Playgrounds: every spot gets one of these.
  swing: () => [...[-1.5, 1.5].flatMap((x) => [bar(x, 0, x, 2.3, -0.7, WOOD, 0.05), bar(x, 0, x, 2.3, 0.7, WOOD, 0.05), box(0.1, 0.1, 1.5, x, 2.25, 0, WOOD)]), box(3.1, 0.1, 0.1, 0, 2.3, 0, WOOD), ...[-0.7, 0.7].flatMap((x) => [bar(x - 0.2, 0.55, x - 0.2, 2.3, 0, STEEL, 0.012), bar(x + 0.2, 0.55, x + 0.2, 2.3, 0, STEEL, 0.012), box(0.5, 0.05, 0.2, x, 0.5, 0, "#c22f2a")])],
  slide: () => [part(new THREE.BoxGeometry(0.6, 0.05, 2.9).rotateX(0.62).translate(0, 0.95, 0.75), "#e9b13a"), part(new THREE.BoxGeometry(0.05, 0.22, 2.9).rotateX(0.62).translate(-0.3, 1.04, 0.75), "#c22f2a"), part(new THREE.BoxGeometry(0.05, 0.22, 2.9).rotateX(0.62).translate(0.3, 1.04, 0.75), "#c22f2a"), box(0.9, 0.08, 0.9, 0, 1.75, -0.85, WOOD), ...[-0.42, 0.42].flatMap((x) => [box(0.09, 2.7, 0.09, x, 0, -1.25, WOOD), box(0.09, 2.7, 0.09, x, 0, -0.45, WOOD)]), box(1.1, 0.07, 1.1, 0, 2.7, -0.85, "#3f6f9a"), ...[0.35, 0.75, 1.15, 1.5].map((y) => box(0.8, 0.05, 0.05, 0, y, -1.3, STEEL))],
  climb: () => [...[0, 1, 2, 3].flatMap((i) => { const a = i * 1.571 + 0.785; return [part(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6).rotateZ(Math.cos(a) * 0.5).rotateX(-Math.sin(a) * 0.5).translate(Math.cos(a) * 0.62, 1.05, Math.sin(a) * 0.62), "#3f6f9a")]; }), ...[0.5, 1, 1.5].map((y, i) => part(new THREE.TorusGeometry(1.12 - i * 0.33, 0.03, 4, 4).rotateX(Math.PI / 2).rotateY(Math.PI / 4).translate(0, y, 0), "#c22f2a"))],
  rocker: () => [part(new THREE.TorusGeometry(0.15, 0.03, 5, 12).rotateX(Math.PI / 2).translate(0, 0.03, 0), STEEL), rod(0.1, 0.45, 0, 0, 0, STEEL, 0.1, 10), rod(0.17, 0.03, 0, 0, 0, STEEL, 0.17, 10), blob(0.3, 0, 0.62, 0, "#4a9a5a", 0.7), blob(0.17, 0.32, 0.86, 0, "#4a9a5a"), box(0.05, 0.05, 0.42, 0.24, 0.95, 0, "#e9b13a"), box(0.2, 0.06, 0.24, -0.12, 0.82, 0, "#e9b13a")],
  // What a city notes in its register of playgrounds, one model for each kind.
  goal: () => [bar(-1.5, 0, -1.5, 2, 0.5, "#e8eaec", 0.05), bar(1.5, 0, 1.5, 2, 0.5, "#e8eaec", 0.05), bar(-1.5, 2, 1.5, 2, 0.5, "#e8eaec", 0.05), bar(-1.5, 0, -1.5, 1.6, -0.5, "#b9bec2", 0.03), bar(1.5, 0, 1.5, 1.6, -0.5, "#b9bec2", 0.03), bar(-1.5, 1.6, 1.5, 1.6, -0.5, "#b9bec2", 0.03), ...[-1.1, -0.66, -0.22, 0.22, 0.66, 1.1].map((x) => bar(x, 0, x, 1.6, -0.5, "#c9cdd0", 0.012)), ...[0.4, 0.8, 1.2].map((y) => bar(-1.5, y, 1.5, y, -0.5, "#c9cdd0", 0.012)), ...[-1.5, 1.5].map((x) => box(0.04, 0.04, 1.05, x, 1.8, 0, "#b9bec2"))],
  carousel: () => [rod(1.0, 0.08, 0, 0.16, 0, "#c8452f", 1.0, 18), rod(0.1, 0.16, 0, 0, 0, STEEL), rod(0.05, 1.0, 0, 0.2, 0, STEEL), rod(0.34, 0.04, 0, 1.1, 0, "#e9b13a", 0.34, 14), ...[0, 1, 2, 3].map((i) => { const a = i * 1.571; return rod(0.025, 0.9, Math.cos(a) * 0.9, 0.22, Math.sin(a) * 0.9, STEEL); }), part(new THREE.TorusGeometry(0.9, 0.025, 5, 20).rotateX(Math.PI / 2).translate(0, 1.1, 0), STEEL)],
  tumblebar: () => [...[[-1.5, 1.3], [-0.3, 1.3], [-0.3, 1], [0.9, 1]].map(([x, y]) => bar(x, 0, x, y + 0.06, 0, WOOD, 0.055)), bar(-1.5, 1.25, -0.3, 1.25, 0, STEEL, 0.02), bar(-0.3, 0.95, 0.9, 0.95, 0, STEEL, 0.02)],
  fitness: () => [rod(0.06, 2.3, -0.6, 0, 0, "#3f6f9a"), rod(0.06, 2.3, 0.6, 0, 0, "#3f6f9a"), bar(-0.6, 2.2, 0.6, 2.2, 0, STEEL, 0.025), bar(-0.6, 1.2, -0.6, 1.2, 0, STEEL), box(0.06, 0.06, 0.7, -0.6, 1.15, 0.35, STEEL), box(0.06, 0.06, 0.7, 0.6, 1.15, 0.35, STEEL), box(1.1, 0.06, 0.35, 0, 0.45, -0.3, "#e9b13a"), rod(0.04, 0.45, 0, 0, -0.3, STEEL)],
  seesaw: () => [part(new THREE.BoxGeometry(3.2, 0.1, 0.2).rotateZ(0.16).translate(0, 0.6, 0), "#e9b13a"), box(0.24, 0.55, 0.3, 0, 0, 0, STEEL), ...[-1, 1].flatMap((s) => [bar(s * 1.15, 0.6 + s * 0.18, s * 1.15, 0.98 + s * 0.18, 0, STEEL, 0.02), box(0.05, 0.04, 0.42, s * 1.15, 0.95 + s * 0.18, 0, "#c22f2a")])],
  beam: () => [box(3, 0.16, 0.16, 0, 0.3, 0, WOOD), box(0.18, 0.3, 0.18, -1.2, 0, 0, WOOD), box(0.18, 0.3, 0.18, 1.2, 0, 0, WOOD), rod(0.14, 0.3, 2, 0, 0.2, WOOD), rod(0.14, 0.45, 2.5, 0, -0.1, WOOD), rod(0.14, 0.6, 3, 0, 0.2, WOOD)],
  tabletennis: () => [box(2.74, 0.1, 1.52, 0, 0.66, 0, "#9ea3a6"), box(0.3, 0.66, 1.2, -0.8, 0, 0, "#8a8f92"), box(0.3, 0.66, 1.2, 0.8, 0, 0, "#8a8f92"), box(0.04, 0.16, 1.6, 0, 0.76, 0, STEEL), box(2.7, 0.005, 0.03, 0, 0.761, 0, "#e8eaec")],
  basket: () => [rod(0.08, 3.4, 0, 0, -0.9, STEEL), box(0.09, 0.09, 0.9, 0, 3.25, -0.45, STEEL), box(1.5, 1, 0.05, 0, 2.85, 0, "#e8eaec"), box(0.5, 0.36, 0.055, 0, 3.0, 0.005, "#c22f2a"), box(0.42, 0.28, 0.06, 0, 3.04, 0.006, "#e8eaec"), part(new THREE.TorusGeometry(0.23, 0.02, 5, 16).rotateX(Math.PI / 2).translate(0, 3.02, 0.28), "#e2632a")],
  skate: () => [part(new THREE.ExtrudeGeometry(new THREE.Shape([[-2, 0], [-2, 0.9], [-1.4, 0.9], [-0.8, 0.5], [-0.1, 0.18], [0.9, 0]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 2.4, bevelEnabled: false }).translate(0, 0, -1.2), "#a7a39b"), bar(-1.4, 0.92, -1.4, 0.92, 0, STEEL), part(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6).rotateX(Math.PI / 2).translate(-1.4, 0.92, 0), STEEL), box(1.8, 0.05, 0.05, 2.2, 0.35, 0, STEEL), rod(0.03, 0.35, 1.5, 0, 0, STEEL), rod(0.03, 0.35, 2.9, 0, 0, STEEL)],
  playhouse: () => [box(1.5, 0.08, 1.3, 0, 0.12, 0, WOOD), ...[[-0.7, -0.6], [0.7, -0.6], [-0.7, 0.6], [0.7, 0.6]].map(([x, z]) => box(0.09, 1.5, 0.09, x, 0, z, WOOD)), box(1.5, 0.6, 0.04, 0, 0.2, -0.6, "#4a8f6a"), box(0.04, 0.6, 1.2, -0.72, 0.2, 0, "#4a8f6a"), box(0.04, 0.6, 1.2, 0.72, 0.2, 0, "#4a8f6a"), ...[-1, 1].map((s) => part(new THREE.BoxGeometry(1.0, 0.05, 1.5).rotateZ(-s * 0.65).translate(s * 0.4, 1.78, 0), "#c8452f"))],
  combo: () => [...MODELS.slide(), ...[0, 1, 2].map((i) => box(0.09, 2.2, 0.09, -2.2, 0, -1.3 + i * 0.42, WOOD)), box(1.8, 0.07, 0.75, -1.3, 1.45, -0.86, WOOD), bar(-2.2, 2.1, -0.4, 2.1, -1.25, STEEL, 0.02), bar(-2.2, 2.1, -0.4, 2.1, -0.45, STEEL, 0.02), ...[0, 1, 2, 3, 4].map((i) => box(0.05, 1.5, 0.05, -2.3, 0, -1.25 + i * 0.2, "#3f6f9a"))],
  boulders: () => [blob(0.55, 0, 0.3, 0, "#8d8a84", 0.75), blob(0.42, 1.1, 0.22, 0.4, "#9a968e", 0.75), blob(0.36, 0.5, 0.18, 1.1, "#827f79", 0.7), rod(0.16, 0.5, -1, 0, 0.5, WOOD), rod(0.16, 0.7, -1.4, 0, 0, WOOD)],
  cableway: () => [...[-4, 4].flatMap((x) => [bar(x, 0, x, 2.9, -0.5, WOOD, 0.07), bar(x, 0, x, 2.9, 0.5, WOOD, 0.07), box(0.12, 0.12, 1.2, x, 2.85, 0, WOOD)]), bar(-4, 2.85, 4, 2.6, 0, STEEL, 0.015), bar(-1, 0.9, -1, 2.72, 0, STEEL, 0.012), rod(0.16, 0.05, -1, 0.85, 0, "#c22f2a", 0.16, 10)],
  /** One end of a speaking tube: somebody at the other end hears what is whispered here. */
  talktube: () => [rod(0.045, 1.25, 0, 0, 0, STEEL), part(new THREE.TorusGeometry(0.14, 0.045, 7, 10, Math.PI).translate(0.14, 1.25, 0), STEEL), part(new THREE.CylinderGeometry(0.17, 0.05, 0.24, 14).rotateZ(-Math.PI / 2).translate(0.36, 1.22, 0), "#e9b13a"), box(0.34, 0.06, 0.34, 0, 0, 0, "#8a8f92")],
  volleynet: () => [rod(0.05, 2.5, -3, 0, 0, STEEL), rod(0.05, 2.5, 3, 0, 0, STEEL), ...[0, 1, 2, 3, 4].map((i) => bar(-3, 1.6 + i * 0.2, 3, 1.6 + i * 0.2, 0, "#e8eaec", i === 4 ? 0.025 : 0.01))],
  signal: () => [rod(0.06, 3.1, 0, 0, 0, STEEL), box(0.3, 0.92, 0.22, 0, 2.3, 0.08, "#14181a"), blob(0.09, 0, 3.06, 0.19, "#ff3b2f"), blob(0.09, 0, 2.77, 0.19, "#4a3a12"), blob(0.09, 0, 2.48, 0.19, "#143a1c"), box(0.17, 0.42, 0.14, 0, 1.15, 0.05, "#e9c84a")],
  cabinet: () => [box(0.95, 1.25, 0.42, 0, 0.05, 0, "#5b6a60"), box(1, 0.05, 0.47, 0, 1.3, 0, "#46534b"), box(0.02, 1.1, 0.01, 0, 0.12, 0.215, "#3c4741"), box(1, 0.05, 0.47, 0, 0, 0, "#3c4741")],
};
const SWAP: Record<string, string[]> = { terrace: ["terrace0", "terrace1", "terrace1", "terrace2", "terrace3", "terraceopen"], play: ["swing", "slide", "climb", "rocker"], bikerack: ["rackfull", "rackfull2", "rackfull", "rackfull3", "rackfull2", "rackfat", "rackfull3", "rack", "rackfull", "rackfull3", "rack", "rackcargo"] };
/** Kinds of things the map may hold; the check complains about any other. */
export const MODEL_NAMES = Object.keys(MODELS);
export const FURNITURE = [...Object.keys(MODELS), ...Object.keys(SWAP)];
/** Which model a thing gets; the same place always the same one. */
export const modelFor = (kind: string, luck: number) => SWAP[kind]?.[Math.floor(luck * SWAP[kind].length)] ?? kind;
const made = new Map<string, THREE.BufferGeometry>();
export function furniture(model: string): THREE.BufferGeometry | null {
  if (!made.has(model)) { const make = MODELS[model]; if (!make) return null; made.set(model, mergeGeometries(make())!); }
  return made.get(model)!;
}
