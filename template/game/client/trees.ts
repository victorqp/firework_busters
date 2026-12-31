import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { rand } from "./textures.ts";

/** How a kind of tree grows: height of the trunk, how far limbs lean out and how much they keep going up, how much shorter each next one is, and how twigs hang. */
interface Habit { trunk: number; thick: number; lean: number; climb: number; shorter: number; hang: number; limbs: number; leader?: boolean; knob?: boolean }
const HABITS = {
  // A broad crown on a short trunk: oak, chestnut, beech.
  broad: { trunk: 0.27, thick: 0.030, lean: 0.74, climb: 0.7, shorter: 0.72, hang: 0, limbs: 6 },
  // The vase of an elm or a cherry, and most street trees.
  vase: { trunk: 0.36, thick: 0.021, lean: 0.52, climb: 1, shorter: 0.68, hang: 0, limbs: 4 },
  // A straight stem right up to the top with side branches all along it: lime, alder, ash, sweet gum.
  oval: { trunk: 0.30, thick: 0.022, lean: 0.85, climb: 0.6, shorter: 0.5, hang: 0.05, limbs: 19, leader: true },
  // Narrow as a broom: poplar, hornbeam and other upright kinds.
  column: { trunk: 0.16, thick: 0.021, lean: 0.24, climb: 1.5, shorter: 0.62, hang: 0, limbs: 14, leader: true },
  // Slender with hanging twigs: birch.
  birch: { trunk: 0.30, thick: 0.014, lean: 0.62, climb: 0.75, shorter: 0.52, hang: 0.75, limbs: 19, leader: true },
  // Long curtains down to the ground: weeping willow.
  weeping: { trunk: 0.34, thick: 0.034, lean: 0.8, climb: 0.85, shorter: 0.74, hang: 2.1, limbs: 6 },
  // Cut back every few years to a thick head with thin rods: pollard willow, and planes along a square.
  pollard: { trunk: 0.50, thick: 0.050, lean: 0.62, climb: 0.9, shorter: 1, hang: 0, limbs: 15, knob: true },
} satisfies Record<string, Habit>;
export type TreeKind = keyof typeof HABITS;
export const TREES = Object.keys(HABITS) as TreeKind[];
/** Different trees of the same kind. */
export const VARIANTS = 2;

const GENUS: Record<string, TreeKind> = {
  Quercus: "broad", Aesculus: "broad", Fagus: "broad", Juglans: "broad", Castanea: "broad", Acer: "broad", Ulmus: "vase", Prunus: "vase", Malus: "vase", Crataegus: "vase", Zelkova: "vase", Robinia: "vase", Gleditsia: "vase", Sorbus: "vase", Amelanchier: "vase", Pyrus: "column",
  Tilia: "oval", Alnus: "oval", Fraxinus: "oval", Liquidambar: "oval", Corylus: "oval", Metasequoia: "column", Taxodium: "column", Populus: "column", Carpinus: "column", Betula: "birch", Salix: "weeping", Platanus: "broad",
};
/** The shape for a tree in the register; where the kind is not known, a mix as it is found along Dutch streets. */
export function treeKind(genus: string, metres: number, seed: number): TreeKind {
  const r = rand(seed);
  if (genus === "Salix") return metres < 6.5 || r < 0.35 ? "pollard" : "weeping";
  if (genus === "Platanus") return metres < 8 && r < 0.4 ? "pollard" : "broad";
  if (genus === "Quercus" && r < 0.12) return "column";
  return GENUS[genus] ?? (r < 0.34 ? "vase" : r < 0.64 ? "oval" : r < 0.86 ? "broad" : r < 0.95 ? "birch" : "column");
}
/** Birches are white, planes grey and yellow, alders dark. */
export function barkTint(genus: string, kind: TreeKind, seed: number): THREE.Color {
  const base = kind === "birch" ? "#ffffff" : genus === "Platanus" ? "#e6e0c4" : genus === "Prunus" ? "#c4a19a" : genus === "Fagus" || genus === "Carpinus" ? "#cfd2d0" : genus === "Alnus" || genus === "Robinia" ? "#a39c96" : "#d2cdc7";
  return new THREE.Color(base).multiplyScalar((kind === "birch" ? 1.5 : 0.85) + rand(seed + 3) * 0.3);
}

const UP = new THREE.Vector3(0, 1, 0);
/** A bare winter tree, one metre high. */
export function winterTree(kind: TreeKind, variant: number): THREE.BufferGeometry {
  const h: Habit = HABITS[kind], parts: THREE.BufferGeometry[] = [], seed = variant * 977 + kind.length * 131 + kind.charCodeAt(0) * 17, r = (n: number) => rand(seed + n);
  const limb = (from: THREE.Vector3, dir: THREE.Vector3, len: number, thick: number, thin: number, sides: number) => {
    const g = new THREE.CylinderGeometry(thin, thick, len, sides, 1, true), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (sides > 4 ? 2 : 1), uv.getY(i) * len * 8);
    parts.push(g.translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir)).translate(from.x, from.y, from.z));
    return from.clone().addScaledVector(dir, len * 0.97);
  };
  let n = 0;
  /** One limb that bends once, and the smaller ones that grow from it. */
  const grow = (from: THREE.Vector3, dir: THREE.Vector3, len: number, thick: number, depth: number) => {
    const sides = depth > 1 ? 5 : 3, k = n++ * 37, bend = new THREE.Vector3((r(k) - 0.5) * 0.35, depth === 0 ? -h.hang : 0.16, (r(k + 1) - 0.5) * 0.35), next = dir.clone().add(bend).normalize();
    const mid = limb(from, dir, len * 0.5, thick, thick * 0.74, sides), tip = depth ? limb(mid, next, len * 0.5, thick * 0.74, thick * 0.46, sides) : limb(mid, next, len * (0.5 + h.hang * 0.35), thick * 0.74, thick * 0.2, 3);
    if (!depth) return;
    const forks = depth > 1 ? 3 : 2 + Math.round(r(k + 2));
    for (let i = 0; i < forks; i++) {
      const a = (i / forks) * 6.283 + r(k + i + 3) * 1.6, out = h.lean * (0.55 + r(k + i + 9) * 0.5), d = next.clone().multiplyScalar(1.05).add(new THREE.Vector3(Math.cos(a) * out, h.climb * 0.32 - (depth === 1 ? h.hang * 0.5 : 0), Math.sin(a) * out)).normalize();
      grow(i === 0 ? mid : tip, d, len * h.shorter * (0.82 + r(k + i + 15) * 0.3), thick * 0.44, depth - 1);
    }
  };
  // The foot is wider, and no trunk is quite straight.
  const slant = new THREE.Vector3((r(500) - 0.5) * 0.09, 1, (r(501) - 0.5) * 0.09).normalize(), foot = limb(new THREE.Vector3(), UP, 0.035, h.thick * 1.45, h.thick, 9);
  let top = limb(foot, slant, h.trunk - 0.035, h.thick, h.thick * 0.78, 9);
  if (h.knob) {
    parts.push(new THREE.IcosahedronGeometry(h.thick * 1.75, 1).scale(1, 0.8, 1).translate(top.x, top.y, top.z));
    for (let i = 0; i < h.limbs; i++) { const a = i * 2.4, out = h.lean * (0.25 + (i / h.limbs) * 0.9); grow(top, new THREE.Vector3(Math.cos(a) * out, 1, Math.sin(a) * out).normalize(), 0.42 * (0.75 + r(i + 520) * 0.4), h.thick * 0.17, 0); }
  } else if (h.leader) {
    const crown = 0.94 - h.trunk, steps = 6; let at = top, thick = h.thick * 0.78;
    for (let s = 0; s < steps; s++) {
      const d = new THREE.Vector3((r(s + 540) - 0.5) * 0.12, 1, (r(s + 550) - 0.5) * 0.12).normalize(), up = limb(at, d, crown / steps, thick, thick * 0.78, s < 3 ? 6 : 3), each = h.limbs / steps;
      for (let i = Math.round(s * each); i < Math.round((s + 1) * each); i++) {
        const a = i * 2.4 + r(i + 560), reach = crown * (kind === "column" ? 0.42 : 0.5) * Math.sin(Math.PI * (0.22 + 0.68 * (s + 0.4) / steps)), low = kind === "column" ? 1.6 : h.climb * (0.7 + s * 0.12);
        grow(at.clone().lerp(up, r(i + 580)), new THREE.Vector3(Math.cos(a) * h.lean, low, Math.sin(a) * h.lean).normalize(), reach, thick * 0.42, 1);
      }
      at = up; thick *= 0.78;
    }
  } else {
    for (let i = 0; i < h.limbs; i++) {
      const a = (i / h.limbs) * 6.283 + r(i + 600) * 0.9, out = h.lean * (0.75 + r(i + 610) * 0.5);
      grow(top.clone().addScaledVector(slant, -r(i + 620) * h.trunk * 0.22), new THREE.Vector3(Math.cos(a) * out, h.climb, Math.sin(a) * out).normalize(), 0.27 * (0.8 + r(i + 630) * 0.4), h.thick * 0.5, 2);
    }
  }
  const g = mergeGeometries(parts.map((p) => { const q = p.index ? p.toNonIndexed() : p; return q; }))!;
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  // Hanging twigs stop above the head of whoever walks below.
  if (min.y < 0) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.12 && Math.hypot(p.getX(i), p.getZ(i)) > 0.08) p.setY(i, 0.12 + (p.getY(i) - min.y) * 0.1); }
  return g.scale(1 / max.y, 1 / max.y, 1 / max.y);
}
