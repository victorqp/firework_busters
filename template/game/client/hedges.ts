import * as THREE from "three";
import { Mesher, triangulate } from "./mesher.ts";
import { rand } from "./textures.ts";

type P = [number, number];
const UP = new THREE.Vector3(0, 1, 0);
/** Soft bumps along a hedge, the same wherever two pieces meet. */
const bump = (x: number, y: number, k: number) => { const a = Math.floor(x / 0.9), b = Math.floor(y / 0.9), f = x / 0.9 - a, g = y / 0.9 - b, r = (i: number, j: number) => rand((a + i) * 731 + (b + j) * 1289 + k * 57), s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g); return (r(0, 0) * (1 - s) + r(1, 0) * s) * (1 - t) + (r(0, 1) * (1 - s) + r(1, 1) * s) * t - 0.5; };

/** A clipped hedge as a gardener leaves it: bulging sides, a rounded top and nothing quite straight. Twigs stick out along its edges. */
export function hedge(rings: P[][], h: number, ground: (x: number, y: number) => number, m: Mesher, twigs: number[][]) {
  const inner: P[][] = [], tall = (x: number, y: number) => h + bump(x, y, 9) * Math.min(0.22, h * 0.2);
  for (const ring of rings) {
    if (ring.length < 3) return;
    const area = ring.reduce((s, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return s + x * v - u * y; }, 0) / 2, turn = Math.sign(area) * (ring === rings[0] ? 1 : -1) || 1;
    const long = ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0), thick = (2 * Math.abs(area)) / long, inset = Math.min(0.17, thick * 0.3);
    const pts: P[] = ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.6)); return Array.from({ length: n }, (_, k): P => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); });
    const out = pts.map((p, i): P => { const q = pts[(i + pts.length - 1) % pts.length], r = pts[(i + 1) % pts.length], x = r[1] - q[1], y = -(r[0] - q[0]), l = Math.hypot(x, y) || 1; return [(x / l) * turn, (y / l) * turn]; });
    const levels: [number, number][] = [[0, -inset * 0.45], [0.35, 0.01], [0.72, 0], [0.92, -inset * 0.4], [1, -inset]];
    const at = (i: number, l: number) => { const [x, y] = pts[i], [nx, ny] = out[i], [t, o] = levels[l], push = o + (l && l < 4 ? bump(x + t, y - t, l) * 0.13 : 0), u = x + nx * push, v = y + ny * push; return new THREE.Vector3(u, ground(x, y) + t * tall(x, y), -v); };
    let far = 0;
    pts.forEach((p, i) => {
      const j = (i + 1) % pts.length, d = Math.hypot(pts[j][0] - p[0], pts[j][1] - p[1]);
      for (let l = 0; l + 1 < levels.length; l++) {
        const c = [at(i, l), at(j, l), at(j, l + 1), at(i, l + 1)], n = new THREE.Vector3().crossVectors(c[1].clone().sub(c[0]), c[3].clone().sub(c[0])).normalize(), o = new THREE.Vector3(out[i][0] + out[j][0], 0, -out[i][1] - out[j][1]);
        if (n.dot(o) < 0) n.negate();
        m.quad(c, n.addScaledVector(UP, 0.18).normalize(), undefined, (q) => { const k = c.indexOf(q); return [(k === 1 || k === 2 ? far + d : far) / 1.2, (levels[k > 1 ? l + 1 : l][0] * h) / 1.2]; });
      }
      far += d;
      const s = Math.round(p[0] * 97 + p[1] * 61);
      for (const [l, share] of [[4, 0.9], [3, 0.55], [2, 0.45], [1, 0.35]]) if (rand(s + l * 13) < share) { const c = at(i, l); twigs.push([c.x, c.y, c.z, 0.55 + rand(s + l) * 0.5, s + l]); }
    });
    inner.push(pts.map((p, i) => [p[0] - out[i][0] * inset, p[1] - out[i][1] * inset]));
  }
  triangulate(inner.map((r) => r.map(([x, y]) => new THREE.Vector3(x, ground(x, y) + tall(x, y), -y))), UP, (a, b, c) => m.tri(a, b, c, UP, (p) => [p.x / 1.2, p.z / 1.2]));
}

/** Leaves around a bush of one metre, so that its outline is not that of a ball. */
export const fringe = (() => {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4, up = 0.1 + rand(i) * 0.85, r = Math.sqrt(1 - up * up * 0.8) * 0.93, c = new THREE.Vector3(Math.cos(a) * r, (up + 0.45) * 0.62, Math.sin(a) * r), side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.34), lift = new THREE.Vector3(Math.cos(a) * 0.28, 0.24, Math.sin(a) * 0.28);
    const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, t]) => c.clone().addScaledVector(side, s).addScaledVector(lift, t)), n = c.clone().add(UP).normalize();
    for (const k of [0, 1, 2, 0, 2, 3, 1, 0, 2, 2, 0, 3]) { pos.push(q[k].x, q[k].y, q[k].z); nor.push(n.x, n.y, n.z); uv.push(k === 1 || k === 2 ? 1 : 0, k > 1 ? 1 : 0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
})();
/** One tuft of leaves: two crossed pictures. */
const TWIG = (() => {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  for (const a of [0.4, 1.97]) { const c = Math.cos(a) * 0.17, s = Math.sin(a) * 0.17; for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1], [1, 0], [0, 0], [1, 1], [1, 1], [0, 0], [0, 1]]) { pos.push((u * 2 - 1) * c, v * 0.3 - 0.13, (u * 2 - 1) * s); nor.push(0, 1, 0); uv.push(u, v); } }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
})();
export function twigMesh(twigs: number[][], mat: THREE.Material) {
  const mesh = new THREE.InstancedMesh(TWIG, mat, twigs.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  twigs.forEach(([x, y, z, s, k], i) => { mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(UP, rand(k) * 6.28), new THREE.Vector3(s, s, s))); const l = 0.8 + rand(k + 3) * 0.4; mesh.setColorAt(i, c.setRGB(l, l, l * 0.92)); });
  return mesh;
}
export function leafPicture() {
  const el = document.createElement("canvas"); el.width = el.height = 128;
  const c = el.getContext("2d")!;
  for (let i = 0; i < 120; i++) {
    const a = rand(i) * 6.28, r = Math.sqrt(rand(i + 200)) * 54, v = 96 + (i / 120) * 90 + rand(i + 50) * 40;
    c.fillStyle = `rgb(${v * 0.98},${v},${v * 0.86})`; c.beginPath(); c.ellipse(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 8.5, 4.2, rand(i + 90) * 3.14, 0, 7); c.fill();
  }
  const t = new THREE.CanvasTexture(el); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
