/**
 * How often does a player get into a chase? Plays rounds in which one player is steered like a careful human,
 * or just strolls about, and counts who was never chased or never found a rascal. Usage: tools/encounters.ts [rounds]
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { toGameMap } from "../template/game/client/mapdata.ts";
import { Sim } from "../template/game/shared/sim.ts";

// Try other numbers without editing the game: SET="boredom.rascal.first=30,nearby.foes=0.5"
const { CONFIG } = await import("../template/game/shared/config.ts");
for (const pair of (process.env.SET ?? "").split(",").filter(Boolean)) { const [k, v] = pair.split("="), path = k.split("."), last = path.pop()!; path.reduce((o: any, p) => o[p], CONFIG)[last] = Number(v); }
const world = JSON.parse(gunzipSync(readFileSync("data/regions/meerhoven/world.json.gz")).toString()), map = toGameMap(world), n = Number(process.argv[2] ?? 30);
const homes = Object.values(world.chunks).flatMap((c: any) => c.buildings).filter((b: any) => b.n).map((b: any) => ({ x: b.o[0] / 100, y: b.o[1] / 100 }));
for (const role of ["rascal", "patrol"] as const) for (const style of ["plays", "strolls"] as const) {
  let never = 0, times = 0, earned = 0, caught = 0; const first: number[] = [];
  for (let i = 0; i < n; i++) {
    const sim: any = new Sim(map, { centre: homes[Math.floor((i + 0.5) * homes.length / n)], humans: [{ id: "me", name: "Me", role }] });
    const me = sim.actor("me"), mind = { goal: "idle", path: [], think: 0, until: 0, cool: 0, target: null, seen: null, noticed: 0, run: false };
    let contact = false, count = 0, at = 0;
    for (let t = 0; !sim.state.over; t += 0.05) {
      // Steered from outside, so that the game still takes this player for a human.
      if (style === "plays") { me.brain = mind; sim.think(me, mind, 0.05); me.brain = null; }
      else { me.brain = mind; if (!mind.path.length) sim.wander(me); mind.goal = "patrol"; mind.think = 9; sim.think(me, mind, 0.05); me.brain = null; if (role === "rascal" && !me.carrying && !me.pending) me.carrying = "small"; }
      for (const e of sim.tick(0.05)) if (e.type === "caught" && (e.id === "me" || e.by === "me")) caught++;
      const now = me.tracks.length > 0;
      if (now && !contact) { if (!count++) at = t; }
      contact = now;
    }
    if (count) first.push(at); else never++;
    times += count;
    earned += me.earned;
  }
  first.sort((a, b) => a - b);
  console.log(`${role} ${style}: never ${never} of ${n}, ${(times / n).toFixed(1)} chases a round, first after ${Math.round(first[first.length >> 1] ?? 0)} s (median), ${Math.round(first.at(-1) ?? 0)} s (latest); €${Math.round(earned / n)} and ${(caught / n).toFixed(1)} catches a round`);
}
