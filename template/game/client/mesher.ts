import * as THREE from "three";

export type UV = (p: THREE.Vector3) => [number, number];

/** Collects triangles, always wound to match a given normal. */
export class Mesher {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = [];
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, n: THREE.Vector3, uv: UV, col?: THREE.Color) {
    const facing = (((b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y)) * n.x + ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)) * n.y
      + ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * n.z);
    for (const p of facing >= 0 ? [a, b, c] : [a, c, b]) {
      this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(...uv(p));
      if (col) this.col.push(col.r, col.g, col.b);
    }
  }
  quad(p: THREE.Vector3[], n: THREE.Vector3, col?: THREE.Color, uv: UV = () => [0, 0]) {
    this.tri(p[0], p[1], p[2], n, uv, col);
    this.tri(p[0], p[2], p[3], n, uv, col);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col.length) g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

export function newell(ring: THREE.Vector3[]) {
  const n = new THREE.Vector3();
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    n.x += (p.y - q.y) * (p.z + q.z); n.y += (p.z - q.z) * (p.x + q.x); n.z += (p.x - q.x) * (p.y + q.y);
  });
  return n.normalize();
}

export function triangulate(rings: THREE.Vector3[][], n: THREE.Vector3, emit: (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => void) {
  const u = Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0).cross(n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u);
  const flat = rings.map((r) => r.map((p) => new THREE.Vector2(p.dot(u), p.dot(v))));
  const all = rings.flat();
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) emit(all[a], all[b], all[c]);
}

/** The part of a wall outline below or above a height. */
export function cutLevel(ring: THREE.Vector3[], y: number, below: boolean) {
  const out: THREE.Vector3[] = [], keep = (p: THREE.Vector3) => (below ? p.y <= y : p.y >= y);
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    if (keep(p)) out.push(p);
    if (p.y !== y && q.y !== y && keep(p) !== keep(q)) out.push(p.clone().lerp(q, (y - p.y) / (q.y - p.y)));
  });
  return out;
}
