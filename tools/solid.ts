/** Whether everything hangs together and stands on the ground: a part that floats in the air is always a mistake. */
import * as THREE from "three";

/** Loose parts of a shape: how many, and how high the lowest of them hangs. `cell` is how large a gap may be, in metres. */
export function floating(shapes: THREE.BufferGeometry[], cell = 0.05): { parts: number; lowest: number } {
  const full = new Map<string, number>(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
  for (const shape of shapes) {
    const g = shape.index ? shape.toNonIndexed() : shape, pos = g.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
      const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (cell * 0.7)));
      for (let u = 0; u <= n; u++) for (let v = 0; u + v <= n; v++) { p.copy(a).multiplyScalar(1 - (u + v) / n).addScaledVector(b, u / n).addScaledVector(c, v / n); full.set(`${Math.round(p.x / cell)},${Math.round(p.y / cell)},${Math.round(p.z / cell)}`, p.y); }
    }
  }
  const seen = new Set<string>(); let parts = 0, lowest = Infinity;
  for (const start of full.keys()) {
    if (seen.has(start)) continue;
    const queue = [start]; seen.add(start); let low = Infinity;
    while (queue.length) {
      const k = queue.pop()!, [x, y, z] = k.split(",").map(Number); low = Math.min(low, full.get(k)!);
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let l = -1; l < 2; l++) { const q = `${x + i},${y + j},${z + l}`; if (full.has(q) && !seen.has(q)) { seen.add(q); queue.push(q); } }
    }
    if (low > cell * 1.6) { parts++; lowest = Math.min(lowest, low); }
  }
  return { parts, lowest };
}
