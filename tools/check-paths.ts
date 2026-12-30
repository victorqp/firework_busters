/** Rides every cycle path and walks every footpath of the region in the real scene, and reports where one gets stuck. */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const { Scenery } = await import("../template/game/client/scene.ts");
const { points } = await import("../template/game/client/world.ts");
const { Surface } = await import("../template/game/shared/surface.ts");
const world = JSON.parse(gunzipSync(readFileSync(`data/regions/${process.argv[2] ?? "meerhoven"}/world.json.gz`)).toString());
const surface = new Surface(world.decks.map(([, h, ...c]: number[]) => [...c.map((v) => v / 100), h / 100] as any));
const scenery = new Scenery(world, "night"); // the night has the most parked cars
while (scenery.buildNext(0, 0));
for (const what of ["bike", "foot"]) {
let open = 0;
const stuck: number[][] = [];
for (const [kind, , , flat] of world.ways) {
  if (kind !== what) continue;
  const line = points(flat), p = { x: line[0][0], y: line[0][1], z: surface.height(line[0][0], line[0][1], 10) ?? 0 };
  const through = line.slice(1).every(([tx, ty]) => {
    for (let n = Math.hypot(tx - p.x, ty - p.y) * 10 + 60; n > 0; n--) {
      const d = Math.hypot(tx - p.x, ty - p.y);
      if (d <= 0.7) return true;
      surface.move(p, ((tx - p.x) / d) * 0.2, ((ty - p.y) / d) * 0.2);
      if (p.z < 1.5) scenery.obstacles.resolve(p, 0.35);
    }
    return false;
  });
  if (through) open++; else stuck.push([Math.round(p.x), Math.round(p.y)]);
}
console.log(`${what === "bike" ? "cycle paths" : "footpaths"} open: ${open}, blocked: ${stuck.length}`, JSON.stringify(stuck));
}
