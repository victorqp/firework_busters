/**
 * Draws the pictures of the trailer from the game's own model, without a graphics card.
 * Usage: node --experimental-transform-types tools/trailer/render.ts <out dir> <landscape|portrait> <part> <parts> [seconds,seconds,...]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const THREE = await import("three");
const { Scenery } = await import("../../template/game/client/scene.ts");
const { People } = await import("../../template/game/client/people.ts");
const { Bicycle } = await import("../../template/game/client/bicycle.ts");
const { reflected } = await import("../../template/game/client/reflection.ts");
const { ball, ring } = await import("../../template/game/client/fireworks.ts");
const { divePose } = await import("../../template/game/shared/dive.ts");
const T = JSON.parse(readFileSync(new URL("./timeline.json", import.meta.url), "utf8"));
const world = JSON.parse(gunzipSync(readFileSync("data/regions/meerhoven/world.json.gz")).toString());

const [out, shape, part, parts, only] = process.argv.slice(2), tall = shape === "portrait", SS = 1.5;
[T.width, T.height] = T.sizes[shape];
const W = Math.round(T.width * SS), H = Math.round(T.height * SS);
type V3 = InstanceType<typeof THREE.Vector3>;
const col = (c: string) => new THREE.Color(c), mix = (a: number, b: number, t: number) => a + (b - a) * t, ease = (t: number) => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };
// The street of all shots but one: Grasplant, seen along its length.
const yaw = (-77 * Math.PI) / 180, A = { x: 604, y: -624 }, F = [-Math.sin(yaw), Math.cos(yaw)], R = [Math.cos(yaw), Math.sin(yaw)];
const at = (ahead: number, right: number) => ({ x: A.x + F[0] * ahead + R[0] * right, y: A.y + F[1] * ahead + R[1] * right });
const headingAhead = Math.atan2(F[1], F[0]);

interface Stage { scenery: InstanceType<typeof Scenery>; people: InstanceType<typeof People>; bike: InstanceType<typeof Bicycle>; rocket: InstanceType<typeof THREE.Mesh>; night: boolean }
function stage(night: boolean, x: number, y: number, chunks: number): Stage {
  const scenery = new Scenery(world, night ? "night" : "day");
  for (let i = 0; i < chunks; i++) scenery.buildNext(x, y);
  (scenery as any).plates.material.color.set("#1b4aa0");
  const people = new People(scenery.scene, 40, night), bike = new Bicycle(night);
  scenery.scene.add(bike.group);
  const rocket = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.5, 10).toNonIndexed(), new THREE.MeshBasicMaterial({ color: "#ff4b3e" }));
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.2, 10).translate(0, 0.35, 0).toNonIndexed(), new THREE.MeshBasicMaterial({ color: "#ffd24f" })), stick = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.7, 5).translate(0, -0.5, 0).toNonIndexed(), new THREE.MeshBasicMaterial({ color: "#c9a36a" }));
  rocket.add(tip, stick);
  rocket.visible = false;
  scenery.scene.add(rocket);
  return { scenery, people, bike, rocket, night };
}

const COATS = ["#34466a", "#8a333a", "#56603f", "#c4943f", "#4f7a6a", "#7a5a86", "#a59c8e", "#2a4552"];
/** People out for a walk, on both pavements. */
function crowd(p: InstanceType<typeof People>, t: number, skip = -1) {
  const looks = ["dog", "walk", "walk", "vest", "walk", "dog", "run", "walk", "walk", "walk"] as const;
  looks.forEach((look, i) => {
    if (i === skip) return;
    const away = i % 3 === 0, v = look === "run" ? 4.2 : 1.7, ahead = 14 + i * 9.5 + (away ? 1 : -1) * v * (t - 6), side = i % 4 === 3 ? -9.4 : 4.6 + (i % 2) * 0.7, q = at(ahead, side);
    p.add({ ...q, z: 0, heading: headingAhead + (away ? 0 : Math.PI), speed: v, phase: t * v * (look === "run" ? 2.1 : 3.3) + i, seed: 17 + i * 31, coat: col(look === "run" ? "#e2542a" : COATS[i % COATS.length]), look, bike: false, crouch: false });
  });
}

// "2027" as dots, because letters cannot be measured without a browser.
const DIGITS: Record<string, string[]> = { "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"], "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"], "7": ["11111", "00001", "00010", "00100", "00100", "01000", "01000"] };
function writing(text: string): V3[] {
  const dots: V3[] = [];
  [...text].forEach((ch, n) => DIGITS[ch].forEach((row, y) => [...row].forEach((on, x) => { if (on === "1") for (const [dx, dy] of [[0, 0], [0.5, 0], [0, 0.5]]) { const u = (n * 6.4 + x + dx - 12) / 11, v = (3 - y - dy) / 11; dots.push(new THREE.Vector3(R[0] * u, v, -R[1] * u)); } })));
  return dots;
}
let dice = 1;
Math.random = () => { dice = (dice * 16807) % 2147483647; return dice / 2147483647; }; // the same sparks in every process
const shows = T.bursts.map(([t, side, ahead, high, size, color, kind]: any) => ({ t, at: at(ahead, side), high, size, color: col(color), shape: kind === "ball" ? ball(150) : kind === "ring" ? ring() : writing(kind) }));

/** Sparks as points of light: x, y, z, r, g, b, size. Also returns the light they throw on the street. */
function sparks(t: number) {
  const dots: number[][] = [], flash: { p: V3; c: InstanceType<typeof THREE.Color>; k: number }[] = [];
  for (const s of shows) {
    const rise = t - (s.t - 0.9), a = t - s.t;
    if (rise > 0 && a < 0) for (let i = 0; i < 14; i++) { const u = Math.max(0, (rise - i * 0.02) / 0.9); dots.push([s.at.x + Math.sin(u * 9 + i) * 0.2, (1 - (1 - u) ** 2) * s.high, -s.at.y, 1, 0.8, 0.5, 0.7 * (1 - i / 14)]); }
    if (a < 0 || a > 2.9) continue;
    flash.push({ p: new THREE.Vector3(s.at.x, s.high, -s.at.y), c: s.color, k: s.size * Math.exp(-2.2 * a) });
    for (const v of s.shape) for (let lag = 0; lag < 5; lag++) {
      const b = Math.max(0, a - lag * 0.05), k = (1 - Math.exp(-1.7 * b)) / 1.7 * 34 * s.size, fade = Math.max(0, 1 - b / 2.8) * (1 - lag * 0.18) * (b > 1.2 ? 0.7 + 0.3 * Math.sin(t * 22 + v.x * 90) : 1), white = Math.max(0, 1 - b * 2);
      dots.push([s.at.x + v.x * k, s.high + v.y * k - 1.5 * b * b, -s.at.y + v.z * k, mix(s.color.r, 1, white) * fade * 1.7, mix(s.color.g, 1, white) * fade * 1.7, mix(s.color.b, 0.9, white) * fade * 1.7, 0.85]);
    }
  }
  return { dots, flash };
}

function draw(s: Stage, cam: InstanceType<typeof THREE.PerspectiveCamera>, t: number, reach: number, fire: ReturnType<typeof sparks>): Buffer {
  const scene = s.scenery.scene, x = cam.position.x, y = -cam.position.z;
  if (tall) cam.fov = Math.min(98, cam.fov * 1.24); // keep the street in view on an upright screen
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  scene.updateMatrixWorld(true);
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), frustum = new THREE.Frustum().setFromProjectionMatrix(vp), ball0 = new THREE.Sphere(new THREE.Vector3(), 8);
  const depth = new Float32Array(W * H).fill(Infinity), color = new Float32Array(W * H * 3), haze = scene.background as InstanceType<typeof THREE.Color>, high = col(s.night ? "#050918" : "#4f94dc"), low = col(s.night ? "#26305c" : "#eef0ee");
  // Sky with stars, or the glow of the sun.
  const dir = new THREE.Vector3(), toSun = new THREE.Vector3(0.62, 0.42, 0.72).normalize(), inv = new THREE.Matrix4().multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    dir.set((px / W) * 2 - 1, 1 - (py / H) * 2, 0.5).applyMatrix4(inv).sub(cam.position).normalize();
    const u = Math.pow(Math.max(0, Math.min(1, dir.y * 1.6)), 0.6), i = (py * W + px) * 3;
    let r = mix(low.r, high.r, u), g = mix(low.g, high.g, u), b = mix(low.b, high.b, u);
    if (s.night) { const a = Math.floor(dir.x * 260), c = Math.floor(dir.y * 260), e = Math.floor(dir.z * 260), n = Math.abs(Math.sin(a * 127.1 + c * 311.7 + e * 74.7) * 43758.5453) % 1; if (n > 0.9975 && dir.y > 0.08) { const k = (n - 0.9975) * 260; r += k; g += k; b += k; } }
    else { const k = Math.max(0, dir.dot(toSun)), f = Math.pow(k, 9) * 0.26 + Math.pow(k, 3500) * 4; r += f; g += f * 0.72; b += f * 0.42; }
    color[i] = r; color[i + 1] = g; color[i + 2] = b;
  }
  const sun = new THREE.Vector3(), lights = { ambient: 0, sun: 0 };
  scene.traverse((o: any) => { if (o.isDirectionalLight) { sun.copy(o.position).sub(o.target.position).normalize(); lights.sun = o.intensity; } if (o.isHemisphereLight) lights.ambient = o.intensity; });
  const meshes: any[] = [];
  scene.traverseVisible((o: any) => { if (o.isMesh) meshes.push(o); });
  meshes.sort((a, b) => a.renderOrder - b.renderOrder);
  const v = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()], m = new THREE.Matrix4(), im = new THREE.Matrix4(), mvp = new THREE.Matrix4(), nm = new THREE.Vector3(), q0 = new THREE.Vector3(), tint = new THREE.Color(), fog = scene.fog as any;
  for (const o of meshes) {
    const g = o.geometry, pos = g.attributes.position, nor = g.attributes.normal, vc = g.attributes.color, uv = g.attributes.uv, idx = g.index, mat = o.material, count = o.isInstancedMesh ? o.count : 1;
    const pool = mat.transparent && mat.blending === THREE.AdditiveBlending && mat.map && uv;
    if ((mat.transparent && !pool) || mat.type === "ShaderMaterial") continue;
    if (!o.isInstancedMesh) { if (!g.boundingSphere) g.computeBoundingSphere(); ball0.copy(g.boundingSphere).applyMatrix4(o.matrixWorld); if (!frustum.intersectsSphere(ball0)) continue; }
    const basic = mat.type === "MeshBasicMaterial";
    for (let k = 0; k < count; k++) {
      m.copy(o.matrixWorld);
      if (o.isInstancedMesh) {
        o.getMatrixAt(k, im);
        m.multiply(im);
        ball0.center.setFromMatrixPosition(m); ball0.radius = 14;
        if (Math.hypot(m.elements[12] - x, m.elements[14] + y) > reach || !frustum.intersectsSphere(ball0)) continue;
      }
      if (o.instanceColor) o.getColorAt(k, tint); else tint.setRGB(1, 1, 1);
      mvp.multiplyMatrices(vp, m);
      const tris = (idx ? idx.count : pos.count) / 3;
      for (let f = 0; f < tris; f++) {
        const id = idx ? [idx.getX(f * 3), idx.getX(f * 3 + 1), idx.getX(f * 3 + 2)] : [f * 3, f * 3 + 1, f * 3 + 2];
        for (let i = 0; i < 3; i++) v[i].set(pos.getX(id[i]), pos.getY(id[i]), pos.getZ(id[i]), 1).applyMatrix4(mvp);
        if (v.every((p) => p.w < 0.1) || v.every((p) => p.x > p.w) || v.every((p) => p.x < -p.w) || v.every((p) => p.y > p.w) || v.every((p) => p.y < -p.w)) continue;
        const poly: number[][] = [];
        for (let i = 0; i < 3; i++) {
          const p = v[i], q = v[(i + 1) % 3], a = p.w - 0.1, b = q.w - 0.1, up = uv ? [uv.getX(id[i]), uv.getY(id[i])] : [0, 0], uq = uv ? [uv.getX(id[(i + 1) % 3]), uv.getY(id[(i + 1) % 3])] : [0, 0];
          if (a >= 0) poly.push([p.x, p.y, p.w, ...up]);
          if (a >= 0 !== b >= 0) { const n = a / (a - b); poly.push([p.x + (q.x - p.x) * n, p.y + (q.y - p.y) * n, 0.1, up[0] + (uq[0] - up[0]) * n, up[1] + (uq[1] - up[1]) * n]); }
        }
        const S = poly.map((p) => [(p[0] / p[2] * 0.5 + 0.5) * W, (0.5 - p[1] / p[2] * 0.5) * H, 1 / p[2], p[3] / p[2], p[4] / p[2]]);
        nm.set(nor.getX(id[0]) + nor.getX(id[1]) + nor.getX(id[2]), nor.getY(id[0]) + nor.getY(id[1]) + nor.getY(id[2]), nor.getZ(id[0]) + nor.getZ(id[1]) + nor.getZ(id[2])).transformDirection(m);
        const light = basic ? 1 : (lights.ambient * (0.75 + 0.25 * nm.y) + lights.sun * Math.max(0, nm.dot(sun))) / Math.PI, base = [mat.color.r * tint.r * (vc ? vc.getX(id[0]) : 1), mat.color.g * tint.g * (vc ? vc.getY(id[0]) : 1), mat.color.b * tint.b * (vc ? vc.getZ(id[0]) : 1)], c = base.map((b) => b * light);
        q0.set(pos.getX(id[0]), pos.getY(id[0]), pos.getZ(id[0])).applyMatrix4(m);
        if (!basic) for (const l of fire.flash) { const d = l.p.distanceTo(q0), n = l.k * 1.5 * (0.35 + 0.65 * Math.max(0, l.p.clone().sub(q0).divideScalar(d).dot(nm))) / (1 + d / 60); c[0] += base[0] * l.c.r * n; c[1] += base[1] * l.c.g * n; c[2] += base[2] * l.c.b * n; }
        if (mat.emissive && !mat.emissiveMap) { c[0] += mat.emissive.r * mat.emissiveIntensity; c[1] += mat.emissive.g * mat.emissiveIntensity; c[2] += mat.emissive.b * mat.emissiveIntensity; }
        if (mat.envMap && mat.reflectivity) { const e = reflected(q0.clone().sub(cam.position).normalize().reflect(nm).y, s.night); c[0] = mix(c[0], e.r, mat.reflectivity); c[1] = mix(c[1], e.g, mat.reflectivity); c[2] = mix(c[2], e.b, mat.reflectivity); }
        for (let i = 1; i + 1 < S.length; i++) {
          const [P, Q, Z] = [S[0], S[i], S[i + 1]], area = (Q[0] - P[0]) * (Z[1] - P[1]) - (Q[1] - P[1]) * (Z[0] - P[0]);
          if (Math.abs(area) < 1e-6 || (area > 0 && mat.side === THREE.FrontSide)) continue;
          const x0 = Math.max(0, Math.floor(Math.min(P[0], Q[0], Z[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(P[0], Q[0], Z[0]))), y0 = Math.max(0, Math.floor(Math.min(P[1], Q[1], Z[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(P[1], Q[1], Z[1])));
          for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
            const qx = px + 0.5, qy = py + 0.5, wb = ((qx - P[0]) * (Z[1] - P[1]) - (qy - P[1]) * (Z[0] - P[0])) / area, wc = ((Q[0] - P[0]) * (qy - P[1]) - (Q[1] - P[1]) * (qx - P[0])) / area, wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            const z = 1 / (wa * P[2] + wb * Q[2] + wc * Z[2]), n = py * W + px;
            if (pool) { const r = Math.hypot((wa * P[3] + wb * Q[3] + wc * Z[3]) * z - 0.5, (wa * P[4] + wb * Q[4] + wc * Z[4]) * z - 0.5) * 2; if (r < 1) { const k = 0.3 * (1 - r) ** 2; color[n * 3] += k; color[n * 3 + 1] += k * 0.78; color[n * 3 + 2] += k * 0.48; } continue; }
            if (mat.depthTest !== false) { if (z >= depth[n]) continue; depth[n] = z; }
            const h = Math.max(0, Math.min(1, (z - fog.near) / (fog.far - fog.near)));
            color[n * 3] = mix(c[0], haze.r, h); color[n * 3 + 1] = mix(c[1], haze.g, h); color[n * 3 + 2] = mix(c[2], haze.b, h);
          }
        }
      }
    }
  }
  // Cables of the bridge.
  scene.traverseVisible((o: any) => {
    if (!o.isLineSegments) return;
    const p = o.geometry.attributes.position, c = o.material.color;
    for (let i = 0; i < p.count; i += 2) {
      const a = new THREE.Vector4(p.getX(i), p.getY(i), p.getZ(i), 1).applyMatrix4(o.matrixWorld).applyMatrix4(vp), b = new THREE.Vector4(p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1), 1).applyMatrix4(o.matrixWorld).applyMatrix4(vp);
      for (let k = 0; k <= 2600; k++) {
        const q = v[0].copy(a).lerp(b, k / 2600);
        if (q.w < 0.2 || Math.abs(q.x) > q.w || Math.abs(q.y) > q.w) continue;
        const px = Math.floor((q.x / q.w * 0.5 + 0.5) * W), py = Math.floor((0.5 - q.y / q.w * 0.5) * H), n = py * W + px;
        if (px < 0 || py < 0 || px >= W || py >= H || q.w > depth[n]) continue;
        for (let j = 0; j < 3; j++) color[n * 3 + j] = [c.r, c.g, c.b][j];
      }
    }
  });
  const glow = (px: number, py: number, pz: number, r: number, g: number, b: number, size: number, soft: boolean) => {
    const q = v[0].set(px, py, pz, 1).applyMatrix4(vp);
    if (q.w < 0.2 || Math.abs(q.x) > q.w * 1.05 || Math.abs(q.y) > q.w * 1.05) return;
    const cx = (q.x / q.w * 0.5 + 0.5) * W, cy = (0.5 - q.y / q.w * 0.5) * H, rad = Math.max(1.1, (size * H) / q.w / 2.8);
    for (let yy = Math.max(0, Math.floor(cy - rad)); yy <= Math.min(H - 1, cy + rad); yy++) for (let xx = Math.max(0, Math.floor(cx - rad)); xx <= Math.min(W - 1, cx + rad); xx++) {
      const d = Math.hypot(xx + 0.5 - cx, yy + 0.5 - cy) / rad, n = yy * W + xx;
      if (d > 1 || q.w > depth[n] + 0.02) continue;
      const k = soft ? (d < 0.2 ? 1 : 0.3 * (1 - d) ** 2) : 1 - d;
      color[n * 3] += r * k; color[n * 3 + 1] += g * k; color[n * 3 + 2] += b * k;
    }
  };
  if (s.night) scene.traverseVisible((o: any) => {
    if (!o.isPoints || !o.geometry.attributes.color) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    if (!frustum.intersectsSphere(o.geometry.boundingSphere)) return;
    const p = o.geometry.attributes.position, c = o.geometry.attributes.color;
    for (let i = 0; i < p.count; i++) { const k = 0.75 + 0.25 * Math.sin(t * 2.4 + p.getX(i) * 7 + p.getY(i) * 11); glow(p.getX(i), p.getY(i), p.getZ(i), c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k, o.material.size, true); }
  });
  for (const d of fire.dots) glow(d[0], d[1], d[2], d[3], d[4], d[5], d[6], false);
  // Smaller, softly limited and in screen colours.
  const w = T.width, h = T.height, img = Buffer.alloc(w * h * 3), curve = (c: number) => { let k = Math.max(0, c); if (k > 0.76) k = 1 - 0.0576 / (k - 0.52); return Math.round((k <= 0.0031308 ? k * 12.92 : 1.055 * k ** (1 / 2.4) - 0.055) * 255); };
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const sum = [0, 0, 0], ax = px * SS, ay = py * SS;
    let n = 0;
    for (let yy = Math.floor(ay); yy < Math.min(H, ay + SS); yy++) for (let xx = Math.floor(ax); xx < Math.min(W, ax + SS); xx++) { const k = (Math.min(yy + 1, ay + SS) - Math.max(yy, ay)) * (Math.min(xx + 1, ax + SS) - Math.max(xx, ax)), i = (yy * W + xx) * 3; for (let c = 0; c < 3; c++) sum[c] += Math.min(1.6, color[i + c]) * k; n += k; }
    for (let c = 0; c < 3; c++) img[(py * w + px) * 3 + c] = curve(sum[c] / n);
  }
  return img;
}

let night: Stage | null = null, day: Stage | null = null;
const [, ringX, ringY] = [0, ...world.landmarks[0].at], names = Object.keys(T.shots);
/** Where the name tag goes on this picture. */
let spot: number[] | null = null;
let tag: { ahead: number; side: number } | null = null;
function frame(t: number): Buffer | null {
  const shot = names.find((n) => t >= T.shots[n][0] && t < T.shots[n][1])!, [from, to] = T.shots[shot] ?? [0, 0], u = (t - from) / (to - from);
  if (!shot || shot === "end") return null;
  const cam = new THREE.PerspectiveCamera(70, W / H, 0.1, 3000);
  cam.rotation.order = "YXZ";
  const look = (x: number, y: number, z: number, w: number, pitch: number, roll = 0) => { cam.position.set(x, z, -y); cam.rotation.set(pitch, w, roll); };
  let fire: ReturnType<typeof sparks> = { dots: [], flash: [] }, reach = 190;
  if (shot === "ring") {
    if (!day) { night = null; day = stage(false, ringX, ringY, 26); }
    const a = 2.2 + u * 1.15, x = ringX + Math.cos(a) * 33.5, y = ringY + Math.sin(a) * 33.5, dirn = Math.atan2(-Math.cos(a + Math.PI / 2), Math.sin(a + Math.PI / 2));
    day.bike.group.visible = true;
    day.bike.update(1 / 24, x, y, 5.5, dirn, 0.4, 1.2);
    day.people.begin();
    for (let i = 0; i < 4; i++) { const b = a + 0.32 + i * 0.5 - u * 0.25, k = i % 2 ? 1.2 : -1; day.people.add({ x: ringX + Math.cos(b) * (33.5 + k), y: ringY + Math.sin(b) * (33.5 + k), z: 5.5, heading: b + Math.PI / 2, speed: 5, phase: t * 7 + i, seed: 40 + i * 13, coat: col(COATS[i * 2]), look: "walk", bike: true, crouch: false }); }
    day.people.end();
    if (u < 0.47) {
      // First from outside, circling the whole bridge.
      const b = 0.75 + u * 0.9, far = tall ? 92 : 98, cx = ringX + Math.cos(b) * far, cy = ringY + Math.sin(b) * far;
      day.bike.group.visible = false;
      look(cx, cy, 17, Math.atan2(cx - ringX, ringY - cy), tall ? 0.13 : 0.16);
    } else look(x, y, 7.35, dirn + 0.2, 0.02);
    day.scenery.update(x, y);
    return draw(day, cam, t, 320, fire);
  }
  night ??= stage(true, A.x, A.y, 34);
  const { people, rocket, scenery } = night;
  people.begin();
  rocket.visible = false;
  const fog = scenery.scene.fog as any;
  fog.near = 40; fog.far = 380;
  const runner = (ahead: number, side: number, away: boolean, coat: string, seed: number, look: "walk" | "vest", speed = 6.2) => { const q = at(ahead, side); people.add({ ...q, z: 0, heading: headingAhead + (away ? 0 : Math.PI), speed, phase: t * speed * 1.9 + seed, seed, coat: col(coat), look, bike: false, crouch: false }); return q; };
  const hold = (ahead: number, side: number, away: boolean) => { const s = away ? 1 : -1, q = at(ahead + s * 0.42, side + s * 0.27); rocket.visible = true; rocket.position.set(q.x, 1.35 + Math.sin(t * 24) * 0.03, -q.y); rocket.rotation.set(0, headingAhead, -0.45 * s); };
  if (shot === "dive") {
    const e = at(9, 1.5), p = divePose({ from: { x: e.x - 60, y: e.y + 40, height: 380 }, to: { ...e, eye: 1.75 }, along: yaw, facing: yaw }, Math.min(1, u * 1.02));
    crowd(people, t);
    look(p.x, p.y, p.height, p.yaw, p.pitch);
    cam.fov = p.fov;
    const k = Math.min(1, p.height / 120);
    fog.near = 40 + 1100 * k; fog.far = 380 + 3000 * k;
    reach = p.height > 60 ? 420 : 200;
  } else if (shot === "street") {
    crowd(people, t);
    const q = at(9 + u * 9, 1.5 + ease(u) * 1.1);
    look(q.x, q.y, 1.75 - ease(u) * 0.1, yaw - ease(u * 1.2) * 0.42, 0.03 + u * 0.03);
  } else if (shot === "chase") {
    const run = 27 - (t - from) * 7.2;
    crowd(people, t, 1);
    runner(run, 0.5, false, "#3a3f4a", 11, "walk"); hold(run, 0.5, false);
    runner(run + 4.4 - u * 1.5, 1.4, false, "#e6ea3c", 23, "vest", 6.6);
    const q = at(run - 4.6, 0.1);
    look(q.x, q.y, 1.05, yaw + 0.03, 0.09, Math.sin(t * 13) * 0.006);
    cam.fov = 58;
  } else if (shot === "boom") {
    crowd(people, t);
    fire = sparks(t);
    const q = at(10 + u * 2, 0.4);
    look(q.x, q.y, 1.7, yaw, mix(0.3, 0.42, ease(u * 3)));
  } else if (shot === "catch") {
    const s = Math.min(1, (t - from) / (T.caught - from)), me = 14 + 7 * s * (T.caught - from), gap = mix(5.5, 0.95, ease(s));
    crowd(people, t, 2);
    runner(me + gap, 1.0, true, s > 0.25 ? "#b3262e" : "#3a3f4a", 11, "walk", s < 1 ? 6.2 : 0.2); hold(me + gap, 1.0, true);
    const q = at(me, 0.9);
    tag = { ahead: me + gap, side: 1.0 };
    look(q.x, q.y, 1.66 + Math.abs(Math.sin(t * 9)) * 0.05 * (1 - (s >= 1 ? 1 : 0)), yaw, -0.03, Math.sin(t * 9) * 0.008);
  }
  people.end();
  const drawn = tag;
  scenery.update(cam.position.x, -cam.position.z);
  const img = draw(night, cam, t, reach, fire);
  if (drawn) { const q = at(drawn.ahead, drawn.side), p = new THREE.Vector3(q.x, 2.08, -q.y).project(cam); spot = [Math.round((p.x + 1) / 2 * T.width), Math.round((1 - p.y) / 2 * T.height)]; tag = null; }
  return img;
}

const total = Math.round(T.shots.end[0] * T.fps), list = only ? only.split(",").map((s) => Math.round(Number(s) * T.fps)) : Array.from({ length: total }, (_, i) => i).filter((i) => i % Number(parts) === Number(part));
for (const i of list) {
  const file = `${out}/f${String(i).padStart(4, "0")}.ppm`;
  if (!only && existsSync(file)) continue;
  spot = null;
  const t0 = performance.now(), img = frame(i / T.fps);
  if (!img) continue;
  if (spot) writeFileSync(file.replace(".ppm", ".json"), JSON.stringify(spot));
  writeFileSync(file, Buffer.concat([Buffer.from(`P6 ${T.width} ${T.height} 255\n`), img]));
  if (only || i % 40 === Number(part)) console.log(i, `${((performance.now() - t0) / 1000).toFixed(1)} s`);
}
