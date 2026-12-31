/**
 * Draws the real game scene without a browser or graphics card, to check geometry and colours.
 * Usage: node --experimental-transform-types tools/shot.ts out.ppm day|night "x,y,height,yawDegrees,pitchDegrees" [...]
 * x and y are metres from the region's origin. Textures are drawn too when @napi-rs/canvas is installed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

let make: ((w: number, h: number) => any) | null = null;
try {
  const { createCanvas, GlobalFonts } = await import("@napi-rs/canvas");
  GlobalFonts.registerFromPath("node_modules/@fontsource-variable/fredoka/files/fredoka-latin-wght-normal.woff2", "Fredoka");
  make = createCanvas;
} catch { /* plain colours */ }
const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 10 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => (make ? make(16, 16) : { getContext: () => ctx, width: 0, height: 0 }) };
const THREE = await import("three");
const { Scenery } = await import("../template/game/client/scene.ts");
const { Traffic } = await import("../template/game/client/traffic.ts");
const { reflected } = await import("../template/game/client/reflection.ts");
const { toGameMap } = await import("../template/game/client/mapdata.ts");

const [out, mode, ...views] = process.argv.slice(2);
const world = JSON.parse(gunzipSync(readFileSync(`data/regions/${process.env.REGION ?? "meerhoven"}/world.json.gz`)).toString());
const scenery = new Scenery(world, mode as any), W = 960, H = 560;
if (process.env.BIKE) {
  const { Bicycle } = await import("../template/game/client/bicycle.ts");
  const bike = new Bicycle(mode === "night"), [x, y, , yaw] = views[0].split(",").map(Number);
  bike.group.visible = true;
  bike.update(0.02, x, y, 0, (yaw * Math.PI) / 180, 0, 0);
  scenery.scene.add(bike.group);
}
if (process.env.CREW) {
  // Everybody next to each other, five metres ahead: patrol, rascal with fireworks (front and back), and passers-by.
  const { People, COATS } = await import("../template/game/client/people.ts"), crowd = new People(scenery.scene, 12, mode === "night"), [x, y, , yaw] = views[0].split(",").map(Number), a = (yaw * Math.PI) / 180;
  const looks = [["patrol", false, 1], ["patrol", false, 0], ["walk", true, 0.35], ["walk", true, 0], ["walk", false, 1], ["vest", false, 1]] as const;
  Object.defineProperty(performance, "now", { value: () => 200 });
  crowd.begin();
  looks.forEach(([look, pack, front], i) => { const side = (i - 2.5) * 1.15, d = 4.6; crowd.add({ x: x - Math.sin(a) * d + Math.cos(a) * side, y: y + Math.cos(a) * d + Math.sin(a) * side, z: 0, heading: a + Math.PI / 2 + Math.PI * front, speed: 1.2, phase: i * 1.3, seed: i * 17 + 3, coat: look === "patrol" ? new THREE.Color("#22397e") : COATS[i], look, pack, bike: false, crouch: false }); });
  crowd.end();
}
const traffic = new Traffic(scenery.scene, world, toGameMap(world), mode as any);
/** Pixels of a texture in linear light, with halves for the distance. */
const pictures = new Map<any, { w: number; h: number; px: Float32Array }[] | null>();
const linear = Float32Array.from({ length: 256 }, (_, i) => ((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))(i / 255));
function picture(map: any) {
  if (pictures.has(map)) return pictures.get(map)!;
  const el = map?.image;
  let out: { w: number; h: number; px: Float32Array }[] | null = null;
  if (make && el?.getContext && el.width > 1) {
    const raw = el.getContext("2d").getImageData(0, 0, el.width, el.height).data, srgb = map.colorSpace === "srgb";
    let w = el.width, h = el.height, px = Float32Array.from(raw, (v: number, i: number) => (i % 4 === 3 || !srgb ? v / 255 : linear[v]));
    out = [{ w, h, px }];
    while (w > 1 && h > 1) {
      const W2 = w >> 1, H2 = h >> 1, q = new Float32Array(W2 * H2 * 4);
      for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) for (let c = 0; c < 4; c++) q[(y * W2 + x) * 4 + c] = (px[(y * 2 * w + x * 2) * 4 + c] + px[(y * 2 * w + x * 2 + 1) * 4 + c] + px[((y * 2 + 1) * w + x * 2) * 4 + c] + px[((y * 2 + 1) * w + x * 2 + 1) * 4 + c]) / 4;
      out.push({ w: W2, h: H2, px: q }); w = W2; h = H2; px = q;
    }
  }
  pictures.set(map, out);
  return out;
}
const image = Buffer.alloc(W * H * views.length * 3);
views.forEach((view, n) => {
  const [x, y, h, yaw, pitch] = view.split(",").map(Number);
  const start = world.chunks;
  for (let i = 0; i < 9; i++) scenery.buildNext(x, y);
  for (let i = 0; i < 1200; i++) traffic.update(0.05, { x, y, z: 0 });
  for (let i = 0; i < 16; i++) scenery.update(x, y);
  const cam = new THREE.PerspectiveCamera(70, W / H, 0.1, 1500);
  cam.rotation.order = "YXZ";
  cam.position.set(x, h, -y);
  cam.rotation.set((pitch * Math.PI) / 180, (yaw * Math.PI) / 180, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  scenery.scene.updateMatrixWorld(true);
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const depth = new Float32Array(W * H).fill(Infinity), color = new Float32Array(W * H * 3), bg = scenery.scene.background as InstanceType<typeof THREE.Color>;
  for (let i = 0; i < W * H; i++) color.set([bg.r, bg.g, bg.b], i * 3);
  const sun = new THREE.Vector3(), lights = { ambient: 0, sun: 0 };
  scenery.scene.traverse((o: any) => { if (o.isDirectionalLight) { sun.copy(o.position).normalize(); lights.sun = o.intensity; } if (o.isHemisphereLight) lights.ambient = o.intensity; });
  const meshes: any[] = [];
  scenery.scene.traverseVisible((o: any) => { if (o.isMesh) meshes.push(o); });
  meshes.sort((a, b) => a.renderOrder - b.renderOrder);
  const v = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()], m = new THREE.Matrix4(), im = new THREE.Matrix4(), nm = new THREE.Vector3(), tint = new THREE.Color();
  const fog = scenery.scene.fog as any;
  for (const o of meshes) {
    const g = o.geometry, pos = g.attributes.position, nor = g.attributes.normal ?? pos, uvs = g.attributes.uv, col = g.attributes.color, idx = g.index, mat = o.material, count = o.isInstancedMesh ? o.count : 1;
    if (mat.transparent || mat.type === "ShaderMaterial") continue;
    const pic = uvs && mat.map ? picture(mat.map) : null, bias = mat.polygonOffset ? mat.polygonOffsetUnits * 0.00002 : 0;
    const lit = mat.type === "MeshBasicMaterial";
    for (let k = 0; k < count; k++) {
      m.copy(o.matrixWorld);
      if (o.isInstancedMesh) { o.getMatrixAt(k, im); m.multiply(im); const dx = m.elements[12] - x, dz = m.elements[14] + y; if (dx * dx + dz * dz > 220 * 220) continue; }
      if (o.instanceColor) o.getColorAt(k, tint); else tint.set(1, 1, 1);
      const mvp = new THREE.Matrix4().multiplyMatrices(vp, m), tris = (idx ? idx.count : pos.count) / 3;
      for (let t = 0; t < tris; t++) {
        const id = [0, 1, 2].map((q) => (idx ? idx.getX(t * 3 + q) : t * 3 + q));
        id.forEach((q, i) => v[i].set(pos.getX(q), pos.getY(q), pos.getZ(q), 1).applyMatrix4(mvp));
        if (v.every((p) => p.w < 0.1) || v.every((p) => p.x > p.w) || v.every((p) => p.x < -p.w) || v.every((p) => p.y > p.w) || v.every((p) => p.y < -p.w)) continue;
        // Clip at the near plane, then draw the piece as a fan.
        const poly: { x: number; y: number; w: number; u: number; v: number }[] = [], uv = id.map((q) => (pic ? [uvs.getX(q) * mat.map.repeat.x, uvs.getY(q) * mat.map.repeat.y] : [0, 0]));
        v.forEach((p, i) => { const n = (i + 1) % 3, q = v[n], a = p.w - 0.1, b = q.w - 0.1; if (a >= 0) poly.push({ x: p.x, y: p.y, w: p.w, u: uv[i][0], v: uv[i][1] }); if (a >= 0 !== b >= 0) { const s = a / (a - b); poly.push({ x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s, w: 0.1, u: uv[i][0] + (uv[n][0] - uv[i][0]) * s, v: uv[i][1] + (uv[n][1] - uv[i][1]) * s }); } });
        const s = poly.map((p) => [(p.x / p.w * 0.5 + 0.5) * W, (0.5 - p.y / p.w * 0.5) * H, 1 / p.w, p.u / p.w, p.v / p.w]);
        nm.set(nor.getX(id[0]), nor.getY(id[0]), nor.getZ(id[0])).transformDirection(m);
        const light = lit ? 1 : (lights.ambient * (0.75 + 0.25 * nm.y) + lights.sun * Math.max(0, nm.dot(sun))) / Math.PI;
        const c = [mat.color.r * tint.r * (col ? col.getX(id[0]) : 1) * light, mat.color.g * tint.g * (col ? col.getY(id[0]) : 1) * light, mat.color.b * tint.b * (col ? col.getZ(id[0]) : 1) * light];
        if (mat.emissive && !mat.emissiveMap) { c[0] += mat.emissive.r * mat.emissiveIntensity; c[1] += mat.emissive.g * mat.emissiveIntensity; c[2] += mat.emissive.b * mat.emissiveIntensity; }
        if (mat.envMap && mat.reflectivity) {
          // Mirror the view direction in the triangle, as the graphics card does per pixel.
          const p = new THREE.Vector3(pos.getX(id[0]), pos.getY(id[0]), pos.getZ(id[0])).applyMatrix4(m).sub(cam.position).normalize(), e = reflected(p.reflect(nm).y, mode === "night");
          [e.r, e.g, e.b].forEach((q, i) => { c[i] = c[i] * (1 - mat.reflectivity) + q * mat.reflectivity; });
        }
        // Pictures per metre, to pick the right size of the picture.
        let density = 0;
        if (pic) { const e = Math.hypot(pos.getX(id[1]) - pos.getX(id[0]), pos.getY(id[1]) - pos.getY(id[0]), pos.getZ(id[1]) - pos.getZ(id[0])) * (o.isInstancedMesh ? Math.cbrt(Math.abs(im.determinant())) : 1); density = Math.hypot(uv[1][0] - uv[0][0], uv[1][1] - uv[0][1]) / (e || 1); }
        for (let i = 1; i + 1 < s.length; i++) {
          const [A, B, C] = [s[0], s[i], s[i + 1]], area = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
          if (Math.abs(area) < 1e-6 || (area > 0 && mat.side === THREE.FrontSide)) continue; // back faces, as on the graphics card
          const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(A[0], B[0], C[0]))), y0 = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
          for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
            const qx = px + 0.5, qy = py + 0.5, wb = ((qx - A[0]) * (C[1] - A[1]) - (qy - A[1]) * (C[0] - A[0])) / area, wc = ((B[0] - A[0]) * (qy - A[1]) - (B[1] - A[1]) * (qx - A[0])) / area, wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0) continue;
            const z = 1 / (wa * A[2] + wb * B[2] + wc * C[2]), at = py * W + px;
            let r = 1, gr = 1, bl = 1;
            if (pic) {
              const u = (wa * A[3] + wb * B[3] + wc * C[3]) * z, vv = (wa * A[4] + wb * B[4] + wc * C[4]) * z;
              const level = pic[Math.max(0, Math.min(pic.length - 1, Math.round(Math.log2((z / (H * 0.7)) * density * pic[0].w) + 0.7)))];
              const tx = Math.min(level.w - 1, Math.floor((u - Math.floor(u)) * level.w)), ty = Math.min(level.h - 1, Math.floor((1 - (vv - Math.floor(vv))) * level.h) % level.h), o = (ty * level.w + tx) * 4;
              if (mat.alphaTest && level.px[o + 3] < mat.alphaTest) continue;
              r = level.px[o]; gr = level.px[o + 1]; bl = level.px[o + 2];
            }
            if (mat.depthTest !== false) { const far = z * (1 + bias); if (far >= depth[at]) continue; if (mat.depthWrite !== false) depth[at] = z; }
            if (mat.colorWrite === false) continue;
            const f = Math.max(0, Math.min(1, (z - fog.near) / (fog.far - fog.near)));
            for (let q = 0; q < 3; q++) color[at * 3 + q] = c[q] * [r, gr, bl][q] * (1 - f) + [bg.r, bg.g, bg.b][q] * f;
          }
        }
      }
    }
  }
  // Little lights as dots of light, in front of what is behind them.
  scenery.scene.traverseVisible((o: any) => {
    if (!o.isPoints || !o.geometry.attributes.color) return;
    const pos = o.geometry.attributes.position, col = o.geometry.attributes.color, add = mode === "night";
    for (let i = 0; i < pos.count; i++) {
      const q = v[0].set(pos.getX(i), pos.getY(i), pos.getZ(i), 1).applyMatrix4(vp);
      if (q.w < 0.2 || Math.abs(q.x) > q.w || Math.abs(q.y) > q.w) continue;
      const cx = (q.x / q.w * 0.5 + 0.5) * W, cy = (0.5 - q.y / q.w * 0.5) * H, r = Math.max(0.6, (o.material.size * H) / q.w / 1.4 / 2);
      for (let py = Math.max(0, Math.floor(cy - r)); py <= Math.min(H - 1, cy + r); py++) for (let px = Math.max(0, Math.floor(cx - r)); px <= Math.min(W - 1, cx + r); px++) {
        const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) / r, at = py * W + px;
        if (d > 1 || q.w > depth[at] + 0.02) continue;
        const k = add ? (d < 0.2 ? 1 : 0.32 * (1 - d) ** 2) : 1;
        for (let j = 0; j < 3; j++) { const w = [col.getX(i), col.getY(i), col.getZ(i)][j]; color[at * 3 + j] = add ? color[at * 3 + j] + w * k : w; }
      }
    }
  });
  for (let i = 0; i < W * H * 3; i++) { let c = Math.max(0, color[i]); if (c > 0.76) c = 1 - 0.0576 / (c + 0.24 - 0.76); c = Math.min(1, c); image[n * W * H * 3 + i] = Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255); }
});
writeFileSync(out, Buffer.concat([Buffer.from(`P6 ${W} ${H * views.length} 255\n`), image]));
