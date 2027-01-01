import * as THREE from "three";
import { triangulate } from "./mesher.ts";
import { rand } from "./textures.ts";
import { points } from "./world.ts";

/** Leaves and blades are seen from both sides and lit from above on either, without drawing them twice. */
export function bothSides(m: THREE.MeshLambertMaterial) {
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nnormal = normalize(vNormal);"); };
  m.customProgramCacheKey = () => "bothsides";
  return m;
}

/** At most so many tufts on one square of the map, so that a field does not cost more than a street. */
const MOST = 9000;

/** Three crossed pictures of long grass, a metre wide. Lit from above, or one side would be black. */
const CLUMP = (() => {
  const g = new THREE.BufferGeometry(), pos: number[] = [], uv: number[] = [], nor: number[] = [];
  for (const a of [0.2, 1.25, 2.3]) {
    const c = Math.cos(a) * 0.5, s = Math.sin(a) * 0.5;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) { pos.push((u * 2 - 1) * c, v, (u * 2 - 1) * s); uv.push(u, v); nor.push(0, 1, 0); }
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return g;
})();

export function strawMaterial() {
  const el = document.createElement("canvas"); el.width = 256; el.height = 128;
  const c = el.getContext("2d")!; c.lineCap = "round";
  for (let i = 0; i < 190; i++) {
    // High in the middle and low at the sides, leaning outwards, or the clump would look like a box from afar.
    const side = (rand(i) + rand(i + 400)) - 1, x = 128 + side * 86, lean = side * 46 + (rand(i + 50) - 0.5) * 26, h = (0.3 + rand(i + 90) * 0.68) * (1 - Math.abs(side) ** 1.5 * 0.72) * 128, l = 130 + rand(i + 7) * 90, green = rand(i + 31) < 0.28;
    c.strokeStyle = green ? `rgb(${l * 0.74},${l * 0.8},${l * 0.42})` : `rgb(${l},${l * 0.86},${l * 0.54})`;
    c.lineWidth = 1.5 + rand(i + 3); c.beginPath(); c.moveTo(x, 128); c.quadraticCurveTo(x + lean * 0.2, 128 - h * 0.6, x + lean, 128 - h); c.stroke();
    if (!green && rand(i + 77) < 0.45) { c.lineWidth = 3.4; c.beginPath(); c.moveTo(x + lean * 0.86, 128 - h * 0.92); c.lineTo(x + lean, 128 - h); c.stroke(); } // an ear
  }
  const map = new THREE.CanvasTexture(el); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  return bothSides(new THREE.MeshLambertMaterial({ map, alphaTest: 0.35 }));
}

/** Long grass on everything that is not mown, thicker in some places than in others. */
export function* meadow(pieces: number[][][], ground: (x: number, y: number) => number, mat: THREE.Material, to: THREE.Group, size: number, free: [number, number][] = []): Generator<void> {
  if (!pieces.length) return;
  const up = new THREE.Vector3(0, 1, 0), tris: number[][] = [], rims = new Map<string, number[][]>(), CELL = 2.5;
  // Its edges, except where the map is cut into squares: there the grass goes on.
  const border = (a: number, b: number) => Math.abs(a - b) < 0.02 && Math.abs(a / size - Math.round(a / size)) * size < 0.06;
  for (const rings of pieces) for (const r of rings) { const p = points(r); p.forEach(([ax, ay], i) => {
    const [bx, by] = p[(i + 1) % p.length];
    if (border(ax, bx) || border(ay, by)) return;
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / CELL));
    for (let k = 0; k < n; k++) { const x0 = ax + ((bx - ax) * k) / n, y0 = ay + ((by - ay) * k) / n, x1 = ax + ((bx - ax) * (k + 1)) / n, y1 = ay + ((by - ay) * (k + 1)) / n, c = `${Math.floor((x0 + x1) / 2 / CELL)},${Math.floor((y0 + y1) / 2 / CELL)}`; rims.set(c, [...(rims.get(c) ?? []), [x0, y0, x1, y1]]); }
  }); }
  yield;
  /** How far a spot is from the edge, up to two metres. */
  const inside = (x: number, y: number) => {
    let best = 2;
    const i = Math.floor(x / CELL), j = Math.floor(y / CELL);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const [x0, y0, x1, y1] of rims.get(`${a},${b}`) ?? []) {
      const dx = x1 - x0, dy = y1 - y0, t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
      best = Math.min(best, Math.hypot(x - x0 - t * dx, y - y0 - t * dy));
    }
    return best;
  };
  let whole = 0;
  for (const rings of pieces) {
    triangulate(rings.map((r) => points(r).map(([x, y]) => new THREE.Vector3(x, 0, -y))), up, (a, b, c) => {
      const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)) / 2;
      whole += area; tris.push([a.x, a.z, b.x, b.z, c.x, c.z, area]);
    });
    yield;
  }
  const each = Math.min(1.6, MOST / Math.max(1, whole)), spots: number[][] = [];
  let over = 0, k = 0;
  for (const [ax, az, bx, bz, cx, cz, area] of tris) for (over += area * each; over >= 1; over--) {
    let u = rand(++k * 3), v = rand(k * 3 + 1);
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const x = ax + (bx - ax) * u + (cx - ax) * v, z = az + (bz - az) * u + (cz - az) * v;
    // Around a bench or a bin it is trodden down.
    if (!free.some(([p, q]) => Math.abs(p - x) < 1.7 && Math.abs(q + z) < 1.7)) { const room = inside(x, -z); if (room > 0.3) spots.push([x, z, room]); } // no blade hangs over a road
    if (k % 400 === 0) yield;
  }
  if (!spots.length) return;
  yield;
  const mesh = new THREE.InstancedMesh(CLUMP, mat, spots.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (let i = 0; i < spots.length; i++) {
    const [x, z, room] = spots[i], patch = rand(Math.round(x / 7) * 31 + Math.round(z / 7) * 17), r = rand(i + 11), h = (0.3 + patch * 0.3) * (0.7 + r * 0.6) * Math.min(1, 0.55 + room * 0.45), w = Math.min(1.1 + rand(i + 5) * 0.8, room * 1.9);
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, ground(x, -z) - 0.02, z), q.setFromAxisAngle(up, r * 6.28), new THREE.Vector3(w, h, w)));
    mesh.setColorAt(i, c.setRGB(0.86 + patch * 0.14, 0.88 + r * 0.1, 0.78 + (1 - patch) * 0.16));
    if (i % 400 === 399) yield;
  }
  mesh.userData.soft = true;
  to.add(mesh);
}
