import * as THREE from "three";

export type UV = (p: THREE.Vector3) => [number, number];

/** A list of numbers that grows without leaving the old ones behind: tidying those up stops the game for a moment. */
export class Floats {
  private data: Float32Array<ArrayBuffer>;
  length = 0;
  constructor(size = 96) { this.data = new Float32Array(size); }
  private room(n: number) {
    if (this.length + n <= this.data.length) return;
    const wider = new Float32Array(Math.max(this.length + n, this.data.length * 2));
    wider.set(this.data); this.data = wider;
  }
  add(a: number) { this.room(1); this.data[this.length++] = a; }
  add2(a: number, b: number) { this.room(2); const d = this.data, i = this.length; d[i] = a; d[i + 1] = b; this.length = i + 2; }
  add3(a: number, b: number, c: number) { this.room(3); const d = this.data, i = this.length; d[i] = a; d[i + 1] = b; d[i + 2] = c; this.length = i + 3; }
  /** For a picture of `n` numbers per corner. The list is done with after this. */
  attribute(n: number) { return new THREE.BufferAttribute(this.length === this.data.length ? this.data : this.data.slice(0, this.length), n); }
}

/** Collects triangles, always wound to match a given normal. */
export class Mesher {
  pos = new Floats(); nor = new Floats(); uv = new Floats(); col = new Floats();
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, n: THREE.Vector3, uv: UV, col?: THREE.Color) {
    const facing = (((b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y)) * n.x + ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)) * n.y
      + ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * n.z);
    // Written out, as this runs millions of times.
    const q = facing >= 0 ? b : c, r = facing >= 0 ? c : b, ta = uv(a), tq = uv(q), tr = uv(r);
    const { pos, nor, uv: at } = this;
    pos.add3(a.x, a.y, a.z); pos.add3(q.x, q.y, q.z); pos.add3(r.x, r.y, r.z);
    nor.add3(n.x, n.y, n.z); nor.add3(n.x, n.y, n.z); nor.add3(n.x, n.y, n.z);
    at.add2(ta[0], ta[1]); at.add2(tq[0], tq[1]); at.add2(tr[0], tr[1]);
    if (col) for (let i = 0; i < 3; i++) this.col.add3(col.r, col.g, col.b);
  }
  quad(p: THREE.Vector3[], n: THREE.Vector3, col?: THREE.Color, uv: UV = () => [0, 0]) {
    this.tri(p[0], p[1], p[2], n, uv, col);
    this.tri(p[0], p[2], p[3], n, uv, col);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", this.pos.attribute(3));
    g.setAttribute("normal", this.nor.attribute(3));
    g.setAttribute("uv", this.uv.attribute(2));
    if (this.col.length) g.setAttribute("color", this.col.attribute(3));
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
