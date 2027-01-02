/**
 * Counts the doors and windows on the street side of every house: a front without any is always a mistake.
 * Usage: tools/fronts.ts [region]  -> JSON with the houses whose front is bare
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const { Scenery } = await import("../template/game/client/scene.ts"), H = await import("../template/game/client/houses.ts");
const region = process.argv[2] ?? "meerhoven", world = JSON.parse(gunzipSync(readFileSync(`data/regions/${region}/world.json.gz`)).toString()), sc: any = new Scenery(world, "day");
const bare: any[] = [], few: any[] = []; let homes = 0;
for (const c of Object.values(world.chunks) as any[]) for (const b of c.buildings) {
  if (b.q < 0 || b.t || b.d < 0) continue;
  const top = Math.max(...b.v.filter((_: number, i: number) => i % 3 === 2)) / 100; if (top < 4) continue; homes++;
  const parts = new H.HouseParts(), P = parts.openings; for (const _ of H.house(b, world, parts, false, null, () => {}));
  // The direction the front looks, and how deep the walls lie behind it.
  const ring = b.w[b.d][0].map((i: number) => [(b.o[0] + b.v[i * 3]) / 100, (b.o[1] + b.v[i * 3 + 1]) / 100, b.v[i * 3 + 2] / 100]); let nx = 0, ny = 0;
  ring.forEach((p: number[], i: number) => { const q = ring[(i + 1) % ring.length]; nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (q[0] - p[0]) * (p[2] + q[2]); }); const l = Math.hypot(nx, ny) || 1; nx = -nx / l; ny = -ny / l;
  let n = 0, low = 0; const pos = P.pos.attribute(3).array, nor = P.nor.attribute(3).array, per = pos.length / Math.max(1, P.spot.attribute(2).array.length / 2) | 0;
  void per; for (let i = 0; i < pos.length; i += 18) { const d = nor[i] * nx - nor[i + 2] * ny, deep = (ring[0][0] - pos[i]) * nx + (ring[0][1] + pos[i + 2]) * ny; if (Math.abs(d) > 0.94 && deep > -3 && deep < 5) { n++; if (pos[i + 1] < 2.3) low++; } }
  if ((b.p ?? []).length || (b.l !== undefined && world.layouts[b.l].parts.some((p: any[]) => p[0] === "garage"))) { n++; low++; } // a shop window or a wide garage door
  const where = [world.names[b.q], b.n, b.y, Math.round(ring[0][0]), Math.round(ring[0][1]), n, low, b.l !== undefined ? "photo" : "usual"]; if (!n) bare.push(where); else if (!low) few.push(where);
}
console.log(JSON.stringify({ homes, bare, few }));
