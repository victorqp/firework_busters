import * as THREE from "three";
import { Mesher } from "./mesher.ts";

const UP = new THREE.Vector3(0, 1, 0), WHITE = new THREE.Color("#eef0ec"), NET = new THREE.Color("#2b3034"), POST = new THREE.Color("#e9ebe8"), BOARD = new THREE.Color("#e4e6e3"), RIM = new THREE.Color("#d8562b");

/** Sports grounds in their real colour with the lines of the game, and goals, nets and baskets: [x, y, degrees, length, width, sport, colour; without one the grass of the map stays]. */
export function pitches(props: Record<string, any[][]>, ground: (x: number, y: number) => number): { turf: Mesher; lines: Mesher; things: Mesher } {
  const turf = new Mesher(), lines = new Mesher(), things = new Mesher();
  for (const [cx, cy, deg, long, wide, sport, colour] of (props.pitch ?? []) as [number, number, number, number, number, string, string][]) {
    const L = long / 100, W = wide / 100, a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), tone = new THREE.Color(colour || "#ffffff");
    /** `u` along the field and `v` across it, both from the middle. */
    const at = (u: number, v: number, h: number) => { const x = cx / 100 + c * u - s * v, y = cy / 100 + s * u + c * v; return new THREE.Vector3(x, ground(x, y) + h, -y); };
    const nu = Math.max(1, Math.round(L / 6)), nv = Math.max(1, Math.round(W / 6));
    if (colour) for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u0 = -L / 2 + (i * L) / nu, u1 = u0 + L / nu, v0 = -W / 2 + (j * W) / nv, v1 = v0 + W / nv;
      turf.quad([at(u0, v0, 0.004), at(u1, v0, 0.004), at(u1, v1, 0.004), at(u0, v1, 0.004)], UP, tone, (p) => [p.x / 3, p.z / 3]);
    }
    /** A painted line, in pieces short enough to follow the ground. */
    const line = (u0: number, v0: number, u1: number, v1: number, thick = 0.12) => {
      const len = Math.hypot(u1 - u0, v1 - v0), n = Math.max(1, Math.ceil(len / 6)), du = ((v1 - v0) / (len || 1)) * thick * 0.5, dv = (-(u1 - u0) / (len || 1)) * thick * 0.5;
      for (let i = 0; i < n; i++) { const t = i / n, q = (i + 1) / n, p = (k: number, m: number) => at(u0 + (u1 - u0) * k + du * m, v0 + (v1 - v0) * k + dv * m, 0.006); lines.quad([p(t, 1), p(q, 1), p(q, -1), p(t, -1)], UP, WHITE); }
    };
    const box = (u0: number, v0: number, u1: number, v1: number, thick?: number) => { line(u0, v0, u1, v0, thick); line(u1, v0, u1, v1, thick); line(u1, v1, u0, v1, thick); line(u0, v1, u0, v0, thick); };
    const arc = (u: number, v: number, r: number, from: number, to: number, thick?: number) => { const n = Math.max(4, Math.round((Math.abs(to - from) * r) / 0.8)); for (let i = 0; i < n; i++) { const p = from + ((to - from) * i) / n, q = from + ((to - from) * (i + 1)) / n; line(u + Math.cos(p) * r, v + Math.sin(p) * r, u + Math.cos(q) * r, v + Math.sin(q) * r, thick); } };
    /** An upright or lying bar. */
    const bar = (u0: number, v0: number, h0: number, u1: number, v1: number, h1: number, t: number, col: THREE.Color) => {
      const p = at(u0, v0, h0), q = at(u1, v1, h1), d = q.clone().sub(p).normalize(), side = Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3().crossVectors(d, UP).normalize(), up = new THREE.Vector3().crossVectors(side, d).normalize();
      for (const [x, y, n] of [[1, 0, side], [-1, 0, side.clone().negate()], [0, 1, up], [0, -1, up.clone().negate()]] as [number, number, THREE.Vector3][]) {
        const o = side.clone().multiplyScalar(x * t).addScaledVector(up, y * t), w = (x ? up : side).clone().multiplyScalar(t);
        things.quad([p.clone().add(o).add(w), q.clone().add(o).add(w), q.clone().add(o).sub(w), p.clone().add(o).sub(w)], n, col);
      }
    };
    /** Netting as thin threads, which one can see through. */
    const net = (u0: number, v0: number, u1: number, v1: number, h: number, gap: number) => { const len = Math.hypot(u1 - u0, v1 - v0), n = Math.round(len / gap), m = Math.round(h / gap); for (let i = 1; i < n; i++) { const t = i / n; bar(u0 + (u1 - u0) * t, v0 + (v1 - v0) * t, 0, u0 + (u1 - u0) * t, v0 + (v1 - v0) * t, h, 0.006, POST); } for (let j = 1; j < m; j++) bar(u0, v0, (h * j) / m, u1, v1, (h * j) / m, 0.006, POST); };
    if (sport === "soccer" && L > 20) {
      const full = L > 60 && W > 38, l = (full ? Math.min(L - 2, 105) : L - 1) / 2, w = (full ? Math.min(W - 2, 69) : W - 1) / 2, k = full ? Math.min(1, w / 30) : Math.min(0.55, w / 20);
      box(-l, -w, l, w); line(0, -w, 0, w); arc(0, 0, 9.15 * k, 0, Math.PI * 2); line(-0.12, 0, 0.12, 0, 0.24);
      for (const e of [-1, 1]) {
        line(e * l, -20.16 * k, e * (l - 16.5 * k), -20.16 * k); line(e * (l - 16.5 * k), -20.16 * k, e * (l - 16.5 * k), 20.16 * k); line(e * (l - 16.5 * k), 20.16 * k, e * l, 20.16 * k);
        if (full) {
          line(e * l, -9.16 * k, e * (l - 5.5 * k), -9.16 * k); line(e * (l - 5.5 * k), -9.16 * k, e * (l - 5.5 * k), 9.16 * k); line(e * (l - 5.5 * k), 9.16 * k, e * l, 9.16 * k); line(e * (l - 11 * k) - 0.12, 0, e * (l - 11 * k) + 0.12, 0, 0.24);
          const open = Math.acos(5.5 / 9.15), mid = e > 0 ? Math.PI : 0; arc(e * (l - 11 * k), 0, 9.15 * k, mid - open, mid + open);
        }
        const g = full ? 3.66 : 1.5, h = full ? 2.44 : 2, back = full ? 2 : 1;
        for (const v of [-g, g]) { bar(e * l, v, 0, e * l, v, h, 0.06, POST); bar(e * l, v, h, e * (l + back * 0.5), v, h, 0.03, POST); bar(e * (l + back * 0.5), v, h, e * (l + back), v, 0, 0.03, POST); }
        bar(e * l, -g, h, e * l, g, h, 0.06, POST); net(e * (l + back * 0.75), -g, e * (l + back * 0.75), g, h * 0.72, full ? 0.6 : 0.4);
      }
    } else if (sport === "tennis" && L > 24) {
      const n = Math.max(1, Math.round(W / 18.3)), each = W / n, l = 11.885;
      for (let i = 0; i < n; i++) {
        const m = -W / 2 + (i + 0.5) * each, t = 0.06;
        box(-l, m - 5.485, l, m + 5.485, t); line(-l, m - 4.115, l, m - 4.115, t); line(-l, m + 4.115, l, m + 4.115, t); line(-6.4, m, 6.4, m, t); for (const e of [-1, 1]) line(e * 6.4, m - 4.115, e * 6.4, m + 4.115, t);
        for (const e of [-1, 1]) bar(0, m + e * 6.4, 0, 0, m + e * 6.4, 1.07, 0.05, NET);
        for (let h = 0.12; h < 0.9; h += 0.13) bar(0, m - 6.4, h, 0, m + 6.4, h, 0.012, NET);
        bar(0, m - 6.4, 0.95, 0, m + 6.4, 0.95, 0.035, POST);
      }
    } else if (sport === "basketball" && L > 12) {
      const l = Math.min(L - 1, 28) / 2, w = Math.min(W - 0.6, 15) / 2, k = Math.min(1, w / 7.5), t = 0.06;
      box(-l, -w, l, w, t); line(0, -w, 0, w, t); arc(0, 0, 1.8 * k, 0, Math.PI * 2, t);
      for (const e of [-1, 1]) {
        line(e * l, -2.45 * k, e * (l - 5.8 * k), -2.45 * k, t); line(e * (l - 5.8 * k), -2.45 * k, e * (l - 5.8 * k), 2.45 * k, t); line(e * (l - 5.8 * k), 2.45 * k, e * l, 2.45 * k, t);
        bar(e * (l + 0.3), 0, 0, e * (l + 0.3), 0, 3.3, 0.07, NET); bar(e * (l + 0.3), 0, 3.3, e * (l - 1), 0, 3.3, 0.05, NET);
        for (let h = 2.95; h < 3.95; h += 0.18) bar(e * (l - 1.05), -0.9, h, e * (l - 1.05), 0.9, h, 0.09, BOARD);
        for (let i = 0; i < 8; i++) { const p = (i * Math.PI) / 4, q = p + Math.PI / 4, o = l - 1.4; bar(e * o + Math.cos(p) * 0.23, Math.sin(p) * 0.23, 3.05, e * o + Math.cos(q) * 0.23, Math.sin(q) * 0.23, 3.05, 0.018, RIM); }
      }
    }
  }
  return { turf, lines, things };
}

/** Grounds lie just on top of the paving or grass of the map, their lines just on top of them. */
export function pitchMaterials() {
  const c = Object.assign(document.createElement("canvas"), { width: 128, height: 128 }), x = c.getContext("2d")!;
  x.fillStyle = "#f0f0f0"; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 2600; i++) { const v = 205 + ((i * 7919) % 50); x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect((i * 37.7) % 128, (i * 61.3) % 128, 1.5, 2.2); }
  const map = new THREE.CanvasTexture(c); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const flat = (k: number) => ({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -6 - k, polygonOffsetUnits: -60 - k * 12 });
  return { turf: new THREE.MeshLambertMaterial({ map, ...flat(0) }), lines: new THREE.MeshLambertMaterial(flat(1)) };
}
