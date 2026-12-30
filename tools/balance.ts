/** Lets bots play many rounds against each other and prints how they went. Usage: tools/balance.ts [rounds] */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { toGameMap } from "../template/game/client/mapdata.ts";
import { Sim, standings } from "../template/game/shared/sim.ts";

// Try other numbers without editing the game: SET="catchReward=30,carryVisible=10"
const { CONFIG } = await import("../template/game/shared/config.ts");
for (const pair of (process.env.SET ?? "").split(",").filter(Boolean)) { const [k, v] = pair.split("="); const [a, b] = k.split("."); if (b) (CONFIG as any)[a][b] = Number(v); else (CONFIG as any)[k] = Number(v); }
const world = JSON.parse(gunzipSync(readFileSync("data/regions/meerhoven/world.json.gz")).toString());
let t = performance.now();
const map = toGameMap(world), n = Number(process.argv[2] ?? 12), starts = [[400, -720], [621, -618], [-60, 220], [-800, -900], [600, -60], [100, -1300]];
console.log(`map ${Math.round(performance.now() - t)} ms, ${map.nav.nodes.length} nodes, ${map.open.size} connected`);
const sum = { launched: 0, escaped: 0, caught: 0, firework: 0, reward: 0, wrong: 0, report: 0, penalised: 0, patrol: 0, rascal: 0 }, wins: Record<string, number> = {};
let stuck = 0, slowest = 0, spend = 0;
for (let i = 0; i < n; i++) {
  const [x, y] = starts[i % starts.length], sim = new Sim(map, { centre: { x, y }, humans: [] });
  while (!sim.state.over) {
    t = performance.now();
    for (const e of sim.tick(0.05)) {
      if (e.type in sum) (sum as any)[e.type]++;
      if (e.type === "caught") { sum[e.confiscated]++; if (e.penalised) sum.penalised++; }
    }
    const ms = performance.now() - t;
    slowest = Math.max(slowest, ms);
    spend += ms;
  }
  const r = standings(sim.state);
  sum.patrol += r.patrol; sum.rascal += r.rascal;
  wins[r.winner ?? "draw"] = (wins[r.winner ?? "draw"] ?? 0) + 1;
  stuck += sim.state.actors.filter((a) => a.role === "rascal" && !a.launches && !a.warnings).length;
}
console.log("wins", wins, "idle rascals", stuck);
console.log("per round", Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, +(v / n).toFixed(1)])));
console.log(`per tick ${(spend / n / 18000).toFixed(3)} ms, slowest ${slowest.toFixed(1)} ms`);
