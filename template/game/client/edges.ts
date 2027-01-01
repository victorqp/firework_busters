import * as THREE from "three";
import { Floats, Mesher, triangulate } from "./mesher.ts";
import { bothSides } from "./meadow.ts";
import { NOISE } from "./noise.ts";
import { rand } from "./textures.ts";
import { points, roleOf } from "./world.ts";

type P = [number, number];
/** Made by template/pipeline/details.py: what kind of edge, what lies behind it, and its line with the lower or harder ground on the left. */
export type Edge = [what: string, behind: string, line: number[], /** At which ends a kerb slopes down: 1 the first, 2 the last. */ down?: number, /** How far the ground behind it goes on, in cm. */ room?: number];

const UP = new THREE.Vector3(0, 1, 0), HIGH = 0.07, WIDE = 0.13, RAMP = 0.6;

/** A strip along a line, with for every corner how far it is from the line. */
class Strip {
  pos = new Floats(); nor = new Floats(); uv = new Floats(); lay = new Floats();
  mesh(mat: THREE.Material, order: number) {
    const g = new THREE.BufferGeometry();
    for (const [name, list, n] of [["position", this.pos, 3], ["normal", this.nor, 3], ["uv", this.uv, 2], ["lay", this.lay, 1]] as const) g.setAttribute(name, list.attribute(n));
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = order;
    return m;
  }
}

/** Points of a line with the way outwards at each of them, so that strips keep their width in bends. */
function along(line: P[], ground: (x: number, y: number) => number, fine: number) {
  const pts: P[] = [];
  line.forEach((a, i) => {
    pts.push(a);
    const b = line[i + 1];
    if (!b) return;
    // Extra points where the ground rises or falls in between.
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), bent = len > 0.8 && [0.12, 0.25, 0.5, 0.75, 0.88].some((t) => Math.abs(ground(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) - ground(...a) * (1 - t) - ground(...b) * t) > 0.02);
    const n = bent ? Math.ceil(len / (len < 6 ? 0.5 : 2)) : fine ? Math.ceil(len / fine) : 1;
    for (let k = 1; k < n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  });
  const closed = pts.length > 3 && Math.hypot(pts[0][0] - pts.at(-1)![0], pts[0][1] - pts.at(-1)![1]) < 0.02;
  let far = 0;
  return { closed, pts: pts.map((p, i) => {
    const q = pts[i - 1] ?? (closed ? pts.at(-2)! : p), r = pts[i + 1] ?? (closed ? pts[1] : p);
    const d1 = [p[0] - q[0], p[1] - q[1]], d2 = [r[0] - p[0], r[1] - p[1]], l1 = Math.hypot(...d1) || 1, l2 = Math.hypot(...d2) || 1;
    let nx = d1[1] / l1 + d2[1] / l2, ny = -d1[0] / l1 - d2[0] / l2;
    const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    const lean = Math.hypot(...d1) && Math.hypot(...d2) ? Math.max(0.45, (nx * d2[1] - ny * d2[0]) / l2) : 1;
    if (i) far += Math.hypot(...d1);
    return { x: p[0], y: p[1], nx: nx / lean, ny: ny / lean, far, z: ground(...p), tight: lean < 0.93 };
  }) };
}

const strip = (s: Strip, line: ReturnType<typeof along>["pts"], o1: number, o2: number | ((i: number) => number), h1: (i: number) => number, h2: (i: number) => number, world = true, up = 1) => {
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1], at = (p: typeof a, o: number, h: number) => [p.x + p.nx * o, p.z + h, -(p.y + p.ny * o)];
    const quad = [[a, o1, h1(i)], [b, o1, h1(i + 1)], [b, typeof o2 === "number" ? o2 : o2(i + 1), h2(i + 1)], [a, typeof o2 === "number" ? o2 : o2(i), h2(i)]] as [typeof a, number, number][];
    // Upright faces look at the road, the others up.
    const n = up ? [a.nx * (h1(i) > h2(i) ? 0.25 : 0), 1, -a.ny * (h1(i) > h2(i) ? 0.25 : 0)] : [-a.nx, 0.12, a.ny], l = Math.hypot(...n);
    for (const k of [0, 2, 1, 0, 3, 2]) {
      const [p, o, h] = quad[k], v = at(p, o, h);
      s.pos.add3(v[0], v[1], v[2]); s.nor.add3(n[0] / l, n[1] / l, n[2] / l); s.lay.add(o);
      if (world) s.uv.add2(v[0], v[2]); else s.uv.add2(p.far, up ? o * 2 : h * 2);
    }
  }
};

export interface EdgeMats { soil: THREE.Material; kerb: THREE.Material; gutter: THREE.Material; band: THREE.Material; drain: THREE.Material; verge: THREE.Material; leaves: THREE.Material; tuft: THREE.Material; ground: Record<string, THREE.Material> }

/** How much the ground rises towards the kerbs: everything that lies on a pavement has to know. */
export function slopes(list: Edge[]): (x: number, y: number) => number {
  const cells = new Map<string, number[][]>();
  for (const [what, , flat, , room = 30] of list) if (what === "k") {
    const p = points(flat), wide = Math.max(WIDE + 0.2, room / 100);
    for (let i = 0; i + 1 < p.length; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1], s = [ax, ay, bx, by, wide];
      for (let c = Math.floor((Math.min(ax, bx) - 1.6) / 8); c <= Math.floor((Math.max(ax, bx) + 1.6) / 8); c++) for (let d = Math.floor((Math.min(ay, by) - 1.6) / 8); d <= Math.floor((Math.max(ay, by) + 1.6) / 8); d++) { const k = `${c},${d}`; if (!cells.has(k)) cells.set(k, []); cells.get(k)!.push(s); }
    }
  }
  return (x, y) => {
    let best = 0;
    for (const [ax, ay, bx, by, wide] of cells.get(`${Math.floor(x / 8)},${Math.floor(y / 8)}`) ?? []) {
      const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1, t = ((x - ax) * dx + (y - ay) * dy) / l, o = ((x - ax) * dy - (y - ay) * dx) / l;
      if (t < -0.05 || t > l + 0.05 || o < 0 || o > wide) continue;
      best = Math.max(best, o < WIDE ? HIGH : (HIGH * (wide - o)) / (wide - WIDE));
    }
    return best;
  };
}

/** Kerbs with a face, a top and the pavement sloping down behind them; grass that grows over the edge; bands and drains. */
export function* edging(list: Edge[], ground: (x: number, y: number) => number, mats: EdgeMats): Generator<void, { base: THREE.Object3D[]; near: THREE.Object3D[] }> {
  const kerb = new Strip(), gutter = new Strip(), soil = new Strip(), band = new Strip(), drain = new Strip(), verge = new Strip(), leaves = new Strip(), back = new Map<string, Strip>();
  const tufts: [number, number, number, number][] = [], zero = () => 0, up = slopes(list), lie = (x: number, y: number) => ground(x, y) + up(x, y);
  yield;
  for (const [what, behind, flat, down = 0, room = 30] of list) {
    yield;
    const raw = points(flat);
    if (what === "k") {
      const len = raw.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) : 0), 0);
      // A point a little before the end, from where the kerb slopes down.
      const cut = (list: P[]): P[] => { let left = Math.min(RAMP, len / 3); for (let i = 0; i + 1 < list.length; i++) { const d = Math.hypot(list[i + 1][0] - list[i][0], list[i + 1][1] - list[i][1]); if (d > left) { const t = left / d; return [list[0], [list[i][0] + (list[i + 1][0] - list[i][0]) * t, list[i][1] + (list[i + 1][1] - list[i][1]) * t], ...list.slice(i + 1)]; } left -= d; list = [list[0], ...list.slice(i + 1)]; i--; } return list; };
      let shape = raw;
      if (down & 1) shape = cut(shape);
      if (down & 2) shape = cut([...shape].reverse()).reverse();
      shape = shape.flatMap((p, i): P[] => { const q = shape[i + 1]; if (!q) return [p]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < 3.6) return [p]; const t = 1.6 / l; return [p, [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], [q[0] - (q[0] - p[0]) * t, q[1] - (q[1] - p[1]) * t]]; });
      const line = along(shape, ground, 0).pts, end = line.length - 1, rise = (i: number) => ((down & 1 && i === 0) || (down & 2 && i === end) ? 0.012 : HIGH);
      strip(gutter, line, -0.34, 0, zero, zero, false);
      strip(kerb, line, 0, 0.012, zero, rise, false, 0);
      strip(kerb, line, 0.012, WIDE, rise, rise, false);
      let b = back.get(behind); if (!b) back.set(behind, (b = new Strip()));
      // In a corner the slope stays short, or it would stick out over whatever lies round it.
      const wide = Math.max(WIDE + 0.2, room / 100), near = (i: number) => (line[i].tight || (i && line[i - 1].tight) || line[i + 1]?.tight || (down & 1 && i === 0) || (down & 2 && i === end) ? Math.min(wide, WIDE + 0.24) : wide);
      strip(b, line, WIDE, near, rise, zero);
      if (roleOf(behind) === "grass") for (const p of line) if (rand(Math.round(p.x * 91 + p.y * 57)) < 0.5) tufts.push([p.x + p.nx * 0.24, p.y + p.ny * 0.24, p.z + 0.08, 0.45]);
    } else if (what === "b") strip(band, along(raw, lie, 0).pts, 0, 0.12, zero, zero, false);
    else if (what === "d") strip(drain, along(raw, ground, 0).pts, -0.08, 0.08, zero, zero, false);
    else {
      const line = along(raw, lie, 0).pts;
      // Earth and crumbs lie on the paving along the green, less and less with every hand's breadth.
      strip(soil, line, -0.62, -0.02, zero, zero, false);
      strip(what === "g" ? verge : leaves, line, -0.34, 0.14, zero, zero);
      if (what === "g") for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i], b = line[i + 1], n = Math.floor((b.far - a.far) / 0.32 + rand(Math.round(a.x * 71 + a.y * 37)));
        for (let k = 0; k < n; k++) {
          const s = Math.round(a.x * 100 + a.y * 57 + k * 131), t = (k + rand(s)) / n, o = (rand(s + 1) - 0.42) * 0.34;
          tufts.push([a.x + (b.x - a.x) * t + a.nx * o, a.y + (b.y - a.y) * t + a.ny * o, a.z + (b.z - a.z) * t, 0.3 + rand(s + 2) * 0.34]);
        }
      }
    }
  }
  const base: THREE.Object3D[] = [], near: THREE.Object3D[] = [];
  const strips: [Strip, THREE.Material, number][] = [[gutter, mats.gutter, -53], [soil, mats.soil, -55], [band, mats.band, -53], [drain, mats.drain, -52], [verge, mats.verge, -54], [leaves, mats.leaves, -54], [kerb, mats.kerb, 0]];
  for (const [kind, s] of back) strips.push([s, mats.ground[kind] ?? mats.ground.paving, 0]);
  for (const [s, m, order] of strips) if (s.pos.length) { yield; base.push(s.mesh(m, order)); }
  yield;
  if (tufts.length) {
    const mesh = new THREE.InstancedMesh(TUFT, mats.tuft, tufts.length), m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    tufts.forEach(([x, y, z, s], i) => {
      const r = rand(i * 17 + Math.round(x * 10));
      mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, z - 0.01, -y), q.setFromAxisAngle(UP, r * 6.28), new THREE.Vector3(s, s, s)));
      mesh.setColorAt(i, c.setRGB(0.62 + r * 0.22, 0.72 + rand(i + 5) * 0.16, 0.5));
    });
    mesh.frustumCulled = false; mesh.userData.soft = true;
    near.push(mesh);
  }
  return { base, near };
}

/** A few blades of grass: two crossed pictures. */
const TUFT = (() => {
  const g = new THREE.BufferGeometry(), pos: number[] = [], uv: number[] = [], nor: number[] = [];
  for (const a of [0.3, 1.9]) {
    const c = Math.cos(a) * 0.17, s = Math.sin(a) * 0.17;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) { pos.push((u * 2 - 1) * c, v * 0.17, (u * 2 - 1) * s); uv.push(u, v); nor.push(0, 1, 0); }
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return g;
})();

const picture = (w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat = false) => {
  const el = document.createElement("canvas"); el.width = w; el.height = h; draw(el.getContext("2d")!);
  const t = new THREE.CanvasTexture(el); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};
const grey = (v: number, a = 1) => `rgba(${v},${v},${v - 4},${a})`;

/** The edge of the grass is where the noise says, not where the map has its line. */
export function overgrown(m: THREE.MeshLambertMaterial, blades: boolean) {
  const before = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = (shader, renderer) => {
    before.call(m, shader, renderer);
    if (!shader.fragmentShader.includes("float puff")) shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${NOISE}`);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float lay; varying float vLay; varying vec2 vOver;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLay = lay; vOver = (modelMatrix * vec4(position, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vLay; varying vec2 vOver;")
      .replace("#include <color_fragment>", `#include <color_fragment>
      float grown = -0.02 - 0.16 * puff(vOver * 1.3) * puff(vOver * 0.31 + 5.0) * 1.7 - ${blades ? "0.06 * puff(vOver * 8.0) - 0.035 * puff(vOver * 34.0)" : "0.13 * puff(vOver * 5.0) - 0.08 * puff(vOver * 14.0)"};
      if (vLay < grown) discard;
      // Bare soil shows where the growth is thin.
      float thin = smoothstep(grown + 0.16, grown, vLay);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.085, 0.052), thin * 0.62);`);
  };
  m.customProgramCacheKey = () => `${key}-over${blades}`;
  return m;
}

export function edgeMaterials(night: boolean) {
  // Just in front of the ground below, no more: a large step shows through cars and trees that stand on it.
  const flat = (order: number) => ({ polygonOffset: true, polygonOffsetFactor: -5 + order / 20, polygonOffsetUnits: -36 + order });
  const concrete = picture(256, 64, (c) => {
    c.fillStyle = grey(196); c.fillRect(0, 0, 256, 64);
    for (let i = 0; i < 2600; i++) { c.fillStyle = grey(150 + rand(i) * 90, 0.5); c.fillRect(rand(i + 9e3) * 256, rand(i + 5e3) * 64, 1.6, 1.6); }
    for (let i = 0; i < 9; i++) { c.fillStyle = `rgba(70,74,58,${0.08 + rand(i + 3) * 0.12})`; c.beginPath(); c.ellipse(rand(i + 11) * 256, rand(i + 23) * 64, 26, 9, 0, 0, 7); c.fill(); }
    c.fillStyle = grey(74); c.fillRect(0, 0, 3, 64);
  }, true);
  const dirt = picture(8, 64, (c) => { const g = c.createLinearGradient(0, 64, 0, 0); g.addColorStop(0, "rgba(38,34,28,0)"); g.addColorStop(0.7, "rgba(38,34,28,.16)"); g.addColorStop(1, "rgba(24,21,17,.72)"); c.fillStyle = g; c.fillRect(0, 0, 8, 64); });
  dirt.repeat.set(1, 1 / 0.68); dirt.offset.set(0, 1); // from 34 cm out on the road to the foot of the kerb
  const crumbs = picture(256, 64, (c) => {
    // Darkest and densest next to the green, at the top of the picture, and gone at the other side.
    const g = c.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, "rgba(58,48,32,.62)"); g.addColorStop(0.35, "rgba(62,54,38,.26)"); g.addColorStop(1, "rgba(66,58,44,0)"); c.fillStyle = g; c.fillRect(0, 0, 256, 64);
    for (let i = 0; i < 900; i++) { const y = rand(i + 40) ** 2.4 * 64; c.fillStyle = rand(i) < 0.35 ? `rgba(86,92,44,${0.6 * (1 - y / 64)})` : `rgba(52,42,28,${0.7 * (1 - y / 64)})`; c.fillRect(rand(i + 7e3) * 256, y, 1 + rand(i + 3) * 2, 1 + rand(i + 4) * 1.4); }
  }, true);
  crumbs.wrapT = THREE.ClampToEdgeWrapping; crumbs.repeat.set(1, 1 / 1.2); crumbs.offset.set(0, 1 + 0.04 / 1.2);
  const slots = picture(64, 32, (c) => { c.fillStyle = "#6d7073"; c.fillRect(0, 0, 64, 32); c.fillStyle = "#17181a"; for (let x = 4; x < 64; x += 11) c.fillRect(x, 5, 5, 22); }, true);
  slots.repeat.set(4, 3);
  const blades = picture(128, 64, (c) => {
    c.clearRect(0, 0, 128, 64); c.lineCap = "round";
    for (let i = 0; i < 46; i++) { const x = 14 + rand(i) * 100, lean = (rand(i + 50) - 0.5) * 34, h = 22 + rand(i + 90) * 40, g = 92 + rand(i + 7) * 66; c.strokeStyle = `rgb(${g * 0.86},${g},${g * 0.42})`; c.lineWidth = 2.2; c.beginPath(); c.moveTo(x, 64); c.quadraticCurveTo(x + lean * 0.3, 64 - h * 0.6, x + lean, 64 - h); c.stroke(); }
  });
  const kerb = new THREE.MeshLambertMaterial({ map: concrete, color: "#c9c4ba", side: THREE.DoubleSide });
  return {
    kerb, band: new THREE.MeshLambertMaterial({ map: concrete, color: "#aaa59b", ...flat(-20) }),
    gutter: new THREE.MeshBasicMaterial({ map: dirt, transparent: true, depthWrite: false, ...flat(-18), ...(night ? { opacity: 0.8 } : {}) }),
    // Worn paint: the stones below show through.
    paint: new THREE.MeshLambertMaterial({ map: picture(128, 128, (c) => { c.fillStyle = "#f2f1ec"; c.fillRect(0, 0, 128, 128); for (let i = 0; i < 900; i++) { c.fillStyle = grey(120 + rand(i) * 70, 0.35); c.fillRect(rand(i + 1e3) * 128, rand(i + 2e3) * 128, 1 + rand(i + 3) * 3, 1 + rand(i + 4) * 2); } }, true), ...flat(-24) }),
    halt: new THREE.MeshLambertMaterial({ map: haltPicture(), emissive: "#ffffff", emissiveMap: null, emissiveIntensity: night ? 0.06 : 0 }),
    rail: new THREE.MeshLambertMaterial({ vertexColors: true, ...flat(-27) }),
    soil: new THREE.MeshLambertMaterial({ map: crumbs, transparent: true, depthWrite: false, ...flat(-15) }),
    drain: new THREE.MeshLambertMaterial({ map: slots, ...flat(-22) }),
    tuft: bothSides(new THREE.MeshLambertMaterial({ map: blades, alphaTest: 0.4 })),
    iron: new THREE.MeshLambertMaterial({ map: covers(), alphaTest: 0.5, ...flat(-26) }),
  };
}

/** Gully, manhole, hydrant and open grate next to each other. */
function covers() {
  return picture(512, 128, (c) => {
    const box = (x: number, y: number, w: number, h: number, v: number) => { c.fillStyle = grey(v); c.fillRect(x, y, w, h); };
    box(0, 0, 128, 128, 58); box(8, 8, 112, 112, 96); for (let i = 0; i < 6; i++) box(16, 18 + i * 17, 96, 9, 20);
    c.fillStyle = grey(52); c.beginPath(); c.arc(192, 64, 62, 0, 7); c.fill(); c.fillStyle = grey(104); c.beginPath(); c.arc(192, 64, 54, 0, 7); c.fill();
    c.fillStyle = grey(76); for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) if (Math.hypot(x - 4, y - 4) < 4.4) c.fillRect(192 - 47 + x * 11, 64 - 47 + y * 11, 6, 6);
    c.fillStyle = grey(30); c.fillRect(162, 60, 8, 8); c.fillRect(214, 60, 8, 8);
    box(266, 24, 108, 80, 60); box(273, 31, 94, 66, 118); c.fillStyle = "#c8c8c4"; c.font = "700 40px sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("B", 320, 66);
    box(384, 0, 128, 128, 34); for (let i = 0; i < 9; i++) box(386 + i * 14, 0, 6, 128, 112); for (let i = 0; i < 3; i++) box(384, 20 + i * 44, 128, 4, 92);
  });
}

/** Everything of iron that lies in the street. */
export function lids(props: Record<string, any[][]>, ground: (x: number, y: number) => number): Mesher {
  const m = new Mesher();
  for (const [kind, tile, w, h] of [["gully", 0, 0.5, 0.4], ["manhole", 1, 0.72, 0.72], ["hydrant", 2, 0.42, 0.42]] as const) for (const [cx, cy, deg] of props[kind] ?? []) {
    const x = cx / 100, y = cy / 100, a = ((deg ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), at = (u: number, v: number) => { const px = x + c * u * w - s * v * h, py = y + s * u * w + c * v * h; return new THREE.Vector3(px, ground(px, py) + 0.004, -py); };
    const p = [at(-0.5, -0.5), at(0.5, -0.5), at(0.5, 0.5), at(-0.5, 0.5)], uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    m.quad(p, UP, undefined, (q) => { const i = p.indexOf(q); return [(tile + 0.004 + uv[i][0] * 0.992) / 4, uv[i][1]]; });
  }
  return m;
}

/** Open grates, such as over a cellar window. */
export function grates(props: Record<string, any[][]>, ground: (x: number, y: number) => number): Mesher {
  const m = new Mesher();
  for (const [flat] of (props.grate ?? []) as any[]) triangulate([points(flat).map(([x, y]) => new THREE.Vector3(x, ground(x, y) + 0.004, -y))], UP, (a, b, c) => m.tri(a, b, c, UP, (p) => [p.x, p.z / 3]));
  return m;
}

/** White stripes of zebra crossings: [x, y, direction across the road, width of the road]. */
export function zebras(props: Record<string, any[][]>, ground: (x: number, y: number) => number): Mesher {
  const m = new Mesher();
  for (const [cx, cy, deg, cm] of props.zebra ?? []) {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), wide = cm / 100, n = Math.max(2, Math.round((wide - 0.3) / 1)), step = wide / n;
    for (let i = 0; i < n; i++) {
      const o = -wide / 2 + (i + 0.5) * step, at = (u: number, v: number) => { const x = cx / 100 + c * (o + u * 0.25) - s * v * 1.9, y = cy / 100 + s * (o + u * 0.25) + c * v * 1.9; return new THREE.Vector3(x, ground(x, y) + 0.004, -y); };
      for (const [v0, v1] of [[-1, 0], [0, 1]]) m.quad([at(-1, v0), at(1, v0), at(1, v1), at(-1, v1)], UP, undefined, (p) => [p.x / 1.7, p.z / 1.7]);
    }
  }
  return m;
}

/** Rails: two strips of steel, with a groove in the street for a tram and sleepers for a train. */
export function rails(props: Record<string, any[][]>, ground: (x: number, y: number) => number): Mesher {
  const m = new Mesher(), steel = new THREE.Color("#8d9093"), groove = new THREE.Color("#1d1e20"), wood = new THREE.Color("#5e564c");
  for (const [flat, train] of (props.rail ?? []) as any[]) {
    const line = along(points(flat), ground, 0).pts;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i], b = line[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y), at = (p: typeof a, o: number, h: number) => new THREE.Vector3(p.x + p.nx * o, p.z + h, -(p.y + p.ny * o));
      if (len < 0.02) continue;
      if (train) for (let d = 0.3; d < len; d += 0.6) { const t = d / len, c = { ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }, u = [((b.x - a.x) / len) * 0.13, ((b.y - a.y) / len) * 0.13], v = (s: number, o: number) => { const p = at(c, o, 0.005); p.x += u[0] * s; p.z -= u[1] * s; return p; }; m.quad([v(-1, -1.3), v(1, -1.3), v(1, 1.3), v(-1, 1.3)], UP, wood); }
      for (const s of [-1, 1]) {
        const o = s * 0.7525;
        m.quad([at(a, o - 0.035, 0.01), at(b, o - 0.035, 0.01), at(b, o + 0.035, 0.01), at(a, o + 0.035, 0.01)], UP, steel);
        if (!train) m.quad([at(a, o - s * 0.035, 0.01), at(b, o - s * 0.035, 0.01), at(b, o - s * 0.085, 0.01), at(a, o - s * 0.085, 0.01)], UP, groove);
      }
    }
  }
  return m;
}

/** Signs at the stops, with a picture that tells a bus from a tram. Poles: x, y, height of the ground. */
export function halts(props: Record<string, any[][]>, ground: (x: number, y: number) => number): Mesher {
  const m = new Mesher(), steel = 0.985;
  for (const [kind, tile] of [["stop", 0], ["tramsign", 1]] as const) for (const [cx, cy, deg] of props[kind] ?? []) {
    const x = cx / 100, y = cy / 100, z = ground(x, y), a = (((deg ?? 0) + 90) * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
    const face = (s0: number, s1: number, h0: number, h1: number, u0: number, u1: number, v0: number, v1: number, out: number, back: boolean) => {
      const n = new THREE.Vector3(-uy, 0, -ux).multiplyScalar(back ? -1 : 1), p = [[s0, h0, u0, v0], [s1, h0, u1, v0], [s1, h1, u1, v1], [s0, h1, u0, v1]].map(([s, h]) => new THREE.Vector3(x + ux * s, z + h, -(y + uy * s)).addScaledVector(n, out));
      const uv = back ? [[u1, v0], [u0, v0], [u0, v1], [u1, v1]] : [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      m.quad(p, n, undefined, (q) => uv[p.indexOf(q)] as [number, number]);
    };
    for (const back of [false, true]) { face(0.05, 0.75, 1.95, 2.65, tile / 2 + 0.004, tile / 2 + 0.48, 0.01, 0.97, 0.02, back); face(-0.03, 0.03, 0, 2.75, steel, steel + 0.005, 0.4, 0.5, 0.025, back); }
  }
  return m;
}
function haltPicture() {
  return picture(512, 256, (c) => {
    const sign = (x: number, back: string, ink: string, word: string, tram: boolean) => {
      c.fillStyle = back; c.fillRect(x, 0, 250, 256); c.strokeStyle = ink; c.lineWidth = 6; c.strokeRect(x + 7, 7, 236, 242);
      c.fillStyle = ink;
      if (tram) { c.fillRect(x + 78, 42, 94, 104); c.lineWidth = 7; c.beginPath(); c.moveTo(x + 96, 14); c.lineTo(x + 154, 14); c.moveTo(x + 125, 14); c.lineTo(x + 125, 42); c.stroke(); c.fillRect(x + 62, 158, 126, 7); }
      else { c.fillRect(x + 40, 44, 170, 92); c.beginPath(); c.arc(x + 80, 142, 17, 0, 7); c.arc(x + 172, 142, 17, 0, 7); c.fill(); }
      c.fillStyle = back;
      if (tram) { c.fillRect(x + 90, 56, 70, 42); c.beginPath(); c.arc(x + 98, 126, 8, 0, 7); c.arc(x + 152, 126, 8, 0, 7); c.fill(); } else for (let i = 0; i < 4; i++) c.fillRect(x + 52 + i * 39, 58, 30, 32);
      c.fillStyle = ink; c.font = "800 56px sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(word, x + 125, 207);
    };
    sign(0, "#f3c613", "#16181b", "BUS", false); sign(256, "#1557a6", "#ffffff", "TRAM", true);
    c.fillStyle = "#6d747a"; c.fillRect(506, 0, 6, 256);
  });
}

/** Stone platforms and steps in front of a door, and awnings above it. */
export function doorsteps(props: Record<string, any[][]>, ground: (x: number, y: number) => number): Mesher {
  const m = new Mesher(), stone = new THREE.Color("#a9a59c"), side = new THREE.Color("#8d8981"), white = new THREE.Color("#dcd9d2"), under = new THREE.Color("#8f8c86");
  const slab = (ring: P[], from: number, to: number, top: THREE.Color, face: THREE.Color) => {
    if (ring.length < 3) return;
    const turn = Math.sign(ring.reduce((s, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return s + x * v - u * y; }, 0)) || 1;
    triangulate([ring.map(([x, y]) => new THREE.Vector3(x, to, -y))], UP, (a, b, c) => m.tri(a, b, c, UP, () => [0, 0], top));
    if (from > 1) triangulate([ring.map(([x, y]) => new THREE.Vector3(x, from, -y))], UP, (a, b, c) => m.tri(a, b, c, UP.clone().negate(), () => [0, 0], under));
    ring.forEach(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % ring.length], l = Math.hypot(bx - ax, by - ay); if (l > 0.02) m.quad([new THREE.Vector3(ax, from, -ay), new THREE.Vector3(bx, from, -by), new THREE.Vector3(bx, to, -by), new THREE.Vector3(ax, to, -ay)], new THREE.Vector3(((by - ay) / l) * turn, 0, ((bx - ax) / l) * turn), face); });
  };
  const half = (ring: P[], deg: number, share: number): P[] => {
    const a = (deg * Math.PI) / 180, f = ([x, y]: P) => x * Math.cos(a) + y * Math.sin(a), low = Math.min(...ring.map(f)), high = Math.max(...ring.map(f)), edge = low + (high - low) * share, out: P[] = [];
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length], u = edge - f(p), v = edge - f(q); if (u >= 0) out.push(p); if (u * v < 0) out.push([p[0] + ((q[0] - p[0]) * u) / (u - v), p[1] + ((q[1] - p[1]) * u) / (u - v)]); });
    return out;
  };
  for (const [flat] of (props.platform ?? []) as any[]) { const r = points(flat), z = Math.max(...r.map((p) => ground(...p))); slab(r, z - 0.3, z + 0.18, new THREE.Color("#b3afa6"), new THREE.Color("#e2dfd6")); }
  for (const [flat] of (props.stoop ?? []) as any[]) { const r = points(flat), z = ground(...r[0]); slab(r, z - 0.1, z + 0.16, stone, side); }
  for (const [flat, deg] of (props.steps ?? []) as any[]) { const r = points(flat), z = ground(...r[0]); slab(r, z - 0.1, z + 0.1, stone, side); slab(half(r, deg, 0.66), z, z + 0.2, stone, side); slab(half(r, deg, 0.33), z, z + 0.3, stone, side); }
  for (const [flat] of (props.awning ?? []) as any[]) { const r = points(flat), z = ground(...r[0]); slab(r, z + 2.72, z + 2.9, white, white); }
  return m;
}
