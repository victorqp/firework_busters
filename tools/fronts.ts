/**
 * Looks at the doors and windows as they are drawn, house by house, and finds what cannot be: a front without any, a home without a
 * door or with one nobody fits through, a door or a window over another one, an upper floor without a window, and doors and windows
 * that were measured in a photo but are not there.
 * Usage: tools/fronts.ts [region]  -> JSON with the houses
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const { Scenery } = await import("../template/game/client/scene.ts"), H = await import("../template/game/client/houses.ts");
void Scenery;
const region = process.argv[2] ?? "meerhoven", world = JSON.parse(gunzipSync(readFileSync(`data/regions/${region}/world.json.gz`)).toString());
type Row = (string | number)[];
const bare: Row[] = [], few: Row[] = [], doorless: Row[] = [], narrow: Row[] = [], over: Row[] = [], blind: Row[] = [], lost: Row[] = []; let homes = 0;
for (const c of Object.values(world.chunks) as any[]) for (const b of c.buildings) {
  if (b.q < 0 || b.t || b.d < 0) continue;
  const top = Math.max(...b.v.filter((_: number, i: number) => i % 3 === 2)) / 100; if (top < 4) continue; homes++;
  const parts = new H.HouseParts(), P = parts.openings; for (const _ of H.house(b, world, parts, false, null, () => {}));
  const ring = b.w[b.d][0].map((i: number) => [(b.o[0] + b.v[i * 3]) / 100, (b.o[1] + b.v[i * 3 + 1]) / 100, b.v[i * 3 + 2] / 100]); let nx = 0, ny = 0;
  ring.forEach((p: number[], i: number) => { const q = ring[(i + 1) % ring.length]; nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (q[0] - p[0]) * (p[2] + q[2]); }); const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
  // Every opening is six corners; the third one lies across from the first.
  const pos = P.pos.attribute(3).array, nor = P.nor.attribute(3).array, kind = P.kind.attribute(4).array, all: { door: boolean; a: number; y: number; w: number; h: number; out: number; n: string; front: boolean }[] = [];
  for (let i = 0, k = 0; i < pos.length; i += 18, k += 24) {
    const mx = nor[i], my = -nor[i + 2], ax = pos[i], ay = -pos[i + 2], bx = pos[i + 6], by = -pos[i + 8], ux = -my, uy = mx, a = ax * ux + ay * uy, e = bx * ux + by * uy, deep = (ring[0][0] - ax) * nx + (ring[0][1] - ay) * ny;
    all.push({ door: kind[k] < 0, a: Math.min(a, e), y: pos[i + 1], w: Math.abs(e - a), h: pos[i + 7] - pos[i + 1], out: ax * mx + ay * my, n: `${mx.toFixed(1)},${my.toFixed(1)}`, front: mx * nx + my * ny > 0.94 && deep > -5 && deep < 12 });
  }
  const shop = (b.p ?? []).length || b.m, garage = b.l !== undefined && world.layouts[b.l].parts.some((p: any[]) => p[0] === "garage"), front = all.filter((o) => o.front), who: Row = [world.names[b.q], b.n, b.y, Math.round(ring[0][0]), Math.round(ring[0][1]), b.l !== undefined ? "photo" : "usual"];
  if (!front.length && !shop && !garage) bare.push(who); else if (!front.some((o) => o.y < 1.4) && !shop && !garage) few.push(who);
  const doors = all.filter((o) => o.door);
  if (!doors.length && !shop) doorless.push(who); else if (doors.length && Math.max(...doors.map((o) => o.w)) < 0.78) narrow.push([...who, +Math.max(...doors.map((o) => o.w)).toFixed(2)]);
  // Only where a wall goes up that far; a low front under a big roof has its windows in the roof.
  const tall = b.w.some((f: number[][][], k: number) => { if (!b.e[k]) return false; const r = (f[0] as any[]).map((i: number) => [(b.o[0] + b.v[i * 3]) / 100, (b.o[1] + b.v[i * 3 + 1]) / 100, b.v[i * 3 + 2] / 100]); let mx = 0, my = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length]; mx += (p[1] - q[1]) * (p[2] + q[2]); my += (q[0] - p[0]) * (p[2] + q[2]); }); const m = Math.hypot(mx, my) || 1, a = r.map((p) => -p[0] * ny + p[1] * nx), deep = (ring[0][0] - r[0][0]) * nx + (ring[0][1] - r[0][1]) * ny; return (mx * nx + my * ny) / m > 0.94 && deep > -5 && deep < 12 && Math.max(...r.map((p) => p[2])) > 5.7 && Math.min(...r.map((p) => p[2])) < 3.4 && Math.max(...a) - Math.min(...a) > 2.2; });
  if (front.length && tall && !shop && !front.some((o) => o.y + o.h > 3.4)) blind.push(who);
  // The little window above a door belongs to it.
  if (!shop) search: for (let i = 0; i < all.length; i++) for (let j = 0; j < i; j++) { const p = all[i], q = all[j]; if (p.n !== q.n || Math.abs(p.out - q.out) > 0.12) continue; const w = Math.min(p.a + p.w, q.a + q.w) - Math.max(p.a, q.a), h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y); if (w > 0.12 && h > 0.12) { over.push([...who, p.door || q.door ? "door" : "window", +w.toFixed(1), +h.toFixed(1), ...(process.env.SHOW ? [p, q].map((o) => `${o.door ? "D" : "W"} a${o.a.toFixed(2)} y${o.y.toFixed(2)} ${o.w.toFixed(2)}x${o.h.toFixed(2)} ${o.front ? "F" : "b"} out${o.out.toFixed(2)}`) : [])]); break search; } }
  if (b.l !== undefined && !shop) { const want = world.layouts[b.l].parts.filter((p: any[]) => ["door", "window", "box", "frenchwindow"].includes(p[0]) && p[2] < top - 0.5).length, got = front.length; if (got < want) lost.push([...who, want, got]); }
}
console.log(JSON.stringify({ homes, bare, few, doorless, narrow, over, blind, lost }));
