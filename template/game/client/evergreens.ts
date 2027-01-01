import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Trees that stay green, one metre high. A Scots pine has a bare trunk, bent a little, with limbs that carry clouds of needles at the top. */
const CLOUDS: [x: number, y: number, z: number, r: number][] = [[0.01, 0.91, 0, 0.13], [0.15, 0.8, 0.05, 0.12], [-0.13, 0.82, 0.06, 0.115], [0.03, 0.78, -0.15, 0.115], [0.02, 0.83, 0.14, 0.11], [-0.17, 0.69, -0.05, 0.095], [0.19, 0.66, -0.06, 0.09], [-0.02, 0.67, 0.17, 0.085]];
const TRUNK: [number, number, number][] = [[0, 0, 0], [0.012, 0.3, 0.006], [-0.008, 0.6, 0.012], [0.01, 0.9, 0]];
const between = (a: THREE.Vector3, b: THREE.Vector3, thick: number, thin: number, sides: number) => {
  const way = b.clone().sub(a), len = way.length();
  return new THREE.CylinderGeometry(thin, thick, len * 1.04, sides, 1, true).translate(0, len / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize())).translate(a.x, a.y, a.z).toNonIndexed();
};
export const pineCrown = () => mergeGeometries(CLOUDS.map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, 1).scale(1, 0.58, 1).translate(x, y, z)))!;
export function pineStem() {
  const at = (h: number) => { const i = Math.max(0, TRUNK.findIndex((p) => p[1] >= h) - 1), a = TRUNK[i], b = TRUNK[i + 1], t = (h - a[1]) / (b[1] - a[1]); return new THREE.Vector3(a[0] + (b[0] - a[0]) * t, h, a[2] + (b[2] - a[2]) * t); };
  const parts = TRUNK.slice(1).map((p, i) => between(new THREE.Vector3(...TRUNK[i]), new THREE.Vector3(...p), 0.021 - i * 0.005, 0.016 - i * 0.005, 7));
  // Every cloud sits on a limb that leaves the trunk a little lower down.
  for (const [x, y, z] of CLOUDS.slice(1)) parts.push(between(at(y - 0.12), new THREE.Vector3(x, y, z), 0.008, 0.004, 4));
  return mergeGeometries(parts)!;
}
/** Spruce and the like: cones down to just above the ground. */
export const conifer = () => mergeGeometries([[0.17, 0.42, 0.34], [0.135, 0.36, 0.58], [0.09, 0.32, 0.84]].map(([r, h, y]) => new THREE.ConeGeometry(r, h, 9).translate(0, y, 0)))!;
export const coniferStem = () => new THREE.CylinderGeometry(0.012, 0.02, 0.3, 6).translate(0, 0.15, 0);
