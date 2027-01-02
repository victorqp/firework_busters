/**
 * Walks the whole map from the street, as a player has to: along every path, up every ramp and through every gate, with
 * everything that stands in the way. Prints where one cannot get as JSON.
 * Usage: tools/reach.ts [region]
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Pt } from "../template/game/shared/places.ts";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const { Scenery } = await import("../template/game/client/scene.ts"), { toGameMap } = await import("../template/game/client/mapdata.ts");
const region = process.argv[2] ?? "meerhoven", world = JSON.parse(gunzipSync(readFileSync(`data/regions/${region}/world.json.gz`)).toString()), map: any = toGameMap(world), scenery: any = new Scenery(world, "day");
while (scenery.buildNext(0, 0, 1e6)) { scenery.scene.clear(); scenery.details.length = 0; }
const nav = map.nav, nodes: Pt[] = nav.nodes, links: { to: number }[][] = nav.links, main: Set<number> = map.open;

/** From where somebody stands to the next corner; the height they arrive at, or null. They feel their way round small things. */
function walk(from: [number, number, number], [tx, ty]: Pt): number | null {
  const p = { x: from[0], y: from[1], z: from[2] }; let best = Infinity, still = 0;
  for (let n = Math.hypot(tx - p.x, ty - p.y) * 12 + 200; n > 0; n--) {
    const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy); if (d <= 1) return p.z;
    if (d < best - 0.05) { best = d; still = 0; } else still++;
    const a = Math.atan2(dy, dx) + (still > 8 ? (Math.floor(still / 30) % 2 ? 1.2 : -1.2) : 0);
    map.surface.step(p, Math.cos(a) * 0.15, Math.sin(a) * 0.15, (q: any) => scenery.obstacles.resolve(q, 0.35));
  }
  stuck = [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]; return null;
}
let stuck: number[] = [];
const start = nav.nearest(0, 0, main), at = new Map<number, number[]>([[start, [map.surface.ground(...nodes[start])]]]), queue: [number, number][] = [[start, at.get(start)![0]]], failed: [number, number, number[]][] = [];
for (let i = 0; i < queue.length; i++) {
  const [n, z] = queue[i];
  for (const { to } of links[n]) {
    const h = walk([...nodes[n], z] as [number, number, number], nodes[to]);
    if (h === null) { failed.push([n, to, stuck]); continue; }
    const known = at.get(to); if (known?.some((v) => Math.abs(v - h) < 0.5)) continue;
    if (known) known.push(h); else at.set(to, [h]);
    queue.push([to, h]);
  }
}
const spot = (n: number) => nodes[n].map(Math.round) as Pt, lost = [...main].filter((n) => !at.has(n));
// Places in the open that have paving but that nobody can get to.
console.log(JSON.stringify({ nodes: main.size, lost: lost.map(spot), failed: failed.filter(([a, b]) => main.has(a) && main.has(b)).map(([a, b, at]) => [...spot(a), ...spot(b), at]) }));
