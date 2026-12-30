/**
 * Checks before a map goes online. Every item is a mistake that was made once, so that no new region repeats it.
 * Usage: tools/check.ts [region ...]; without names all regions. Ends with an error when something is wrong.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Pt } from "../template/game/shared/places.ts";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const THREE = await import("three");
const { Scenery } = await import("../template/game/client/scene.ts");
const { toGameMap } = await import("../template/game/client/mapdata.ts");
const { points } = await import("../template/game/client/world.ts");
const { insideRing, snapToWay } = await import("../template/game/shared/places.ts");
const { Walls } = await import("../template/game/shared/walls.ts");
const { Sim, standings } = await import("../template/game/shared/sim.ts");
const { CONFIG } = await import("../template/game/shared/config.ts");

let wrong = 0;
const say = (ok: boolean, what: string, found: string) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${found}`); if (!ok) wrong++; };
/** Real data is never perfect, so most checks allow a small share. */
const few = (what: string, bad: number, all: number, share: number, where: string[] = []) => say(bad <= Math.max(share && 1, all * share), what, `${bad} of ${all}${bad ? ` ${where.slice(0, 5).join(" ")}` : ""}`);
/** The same draws every time, or the result would depend on luck. */
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

function check(id: string) {
  const file = `data/regions/${id}/world.json.gz`, started = performance.now();
  console.log(`\n== ${id}`);
  const world = JSON.parse(gunzipSync(readFileSync(file)).toString()), map = toGameMap(world), chunks: any[] = Object.values(world.chunks);
  const props = (kind: string): any[][] => chunks.flatMap((c) => c.props[kind] ?? []), at = (p: any[]): Pt => [p[0] / 100, p[1] / 100], spot = ([x, y]: Pt) => `(${Math.round(x)},${Math.round(y)})`;

  // -- What the map consists of
  say(statSync(file).size < 8e6, "the download is small enough", `${(statSync(file).size / 1e6).toFixed(1)} MB`);
  const homes = chunks.flatMap((c) => c.buildings).filter((b) => b.n).map((b): Pt => [b.o[0] / 100, b.o[1] / 100]);
  say(homes.length > 20, "houses with a number", String(homes.length));
  say(chunks.some((c) => c.relief), "hills and ditches from the height data", chunks.some((c) => c.relief) ? "present" : "missing: run heights.py and build.py");
  say(props("fence").every((f) => f[2] > 0), "every fence has a height", `${props("fence").length} fences`);
  say(world.neighbourhoods.length > 0 && Boolean(world.shortName), "the region has a name for the messages", world.shortName);

  // -- Nothing stands in the way
  const paths = new Walls(), lines: { kind: string; line: Pt[] }[] = world.ways.map(([kind, , , flat]: any) => ({ kind, line: points(flat) }));
  for (const { kind, line } of lines) if (kind === "bike" || kind === "foot") for (let i = 0; i + 1 < line.length; i++) paths.add(...line[i], ...line[i + 1]);
  const gap = ([x, y]: Pt) => paths.distance(x, y, 6);
  for (const [kind, room] of [["tree", 1.2], ["lamp", 0.8], ["sign", 0.8], ["bench", 1.2], ["bin", 0.9], ["bikerack", 1], ["cabinet", 1]] as const) {
    const bad = props(kind).filter((p) => gap(at(p)) < room);
    few(`${kind} in the way on a path`, bad.length, props(kind).length, 0.01, bad.map((p) => spot(at(p))));
  }
  const blocks = map.walls, inside = (p: Pt) => map.water.at(...p);
  const wet = ["tree", "lamp", "bench", "bin", "sign"].flatMap(props).filter((p) => inside(at(p)));
  few("trees and street furniture in the water", wet.length, props("tree").length, 0.004, wet.map((p) => spot(at(p))));
  const cars = props("park"), body = ([x, y, deg]: any[]) => { const a = (deg * Math.PI) / 180, [u, v] = [Math.cos(a) * 1.9, Math.sin(a) * 1.9]; return [[x / 100 - u, y / 100 - v], [x / 100 + u, y / 100 + v]] as [Pt, Pt]; };
  const parkedIn = cars.filter((c) => !blocks.clear(...body(c)));
  few("parked cars inside a building", parkedIn.length, cars.length, 0.005, parkedIn.map((p) => spot(at(p))));
  const cells = new Map<string, any[][]>();
  for (const c of cars) { const k = `${Math.floor(c[0] / 500)},${Math.floor(c[1] / 500)}`; cells.set(k, [...(cells.get(k) ?? []), c]); }
  const tight = cars.filter((c) => { const [i, j] = [Math.floor(c[0] / 500), Math.floor(c[1] / 500)]; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const o of cells.get(`${i + a},${j + b}`) ?? []) if (o !== c && Math.hypot(o[0] - c[0], o[1] - c[1]) < 170) return true; return false; });
  few("parked cars on top of each other", tight.length, cars.length, 0.005, tight.map((p) => spot(at(p))));

  const scenery: any = new Scenery(world, "night"); // the night has the most parked cars
  while (scenery.buildNext(0, 0));
  const bushes = new Set(scenery.shapes.bush), m = new THREE.Matrix4(), pos = new THREE.Vector3(), size = new THREE.Vector3(), turn = new THREE.Quaternion();
  let all = 0; const over: string[] = [];
  scenery.scene.traverse((o: any) => { if (!o.isInstancedMesh || !bushes.has(o.geometry)) return; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m); m.decompose(pos, turn, size); all++; if (gap([pos.x, -pos.z]) < Math.min(size.x, size.z) * 0.8) over.push(spot([pos.x, -pos.z])); } });
  few("bushes growing over a path", over.length, all, 0.005, over);
  const crowns = props("tree").filter((p) => scenery.constructor && ["Pinus", "Picea", "Abies", "Taxus", "Cedrus", "Pseudotsuga"].includes(p[3]) && (p[2] || 7) * 0.21 < 2.1 && gap(at(p)) < (p[2] || 7) * 0.17);
  few("low branches of evergreens over a path", crowns.length, props("tree").length, 0.002, crowns.map((p) => spot(at(p))));

  for (const what of ["bike", "foot"]) {
    let open = 0; const stuck: string[] = [];
    for (const { kind, line } of lines) {
      if (kind !== what) continue;
      const p = { x: line[0][0], y: line[0][1], z: map.surface.height(line[0][0], line[0][1], 10) ?? 0 };
      const through = line.slice(1).every(([tx, ty]) => {
        for (let n = Math.hypot(tx - p.x, ty - p.y) * 10 + 60; n > 0; n--) {
          const d = Math.hypot(tx - p.x, ty - p.y);
          if (d <= 0.7) return true;
          map.surface.move(p, ((tx - p.x) / d) * 0.2, ((ty - p.y) / d) * 0.2);
          if (p.z - map.surface.ground(p.x, p.y) < 1.5) scenery.obstacles.resolve(p, 0.35);
        }
        return false;
      });
      if (through) open++; else stuck.push(spot([p.x, p.y]));
    }
    few(`${what === "bike" ? "cycle paths" : "footpaths"} that are blocked`, stuck.length, open + stuck.length, 0.02, stuck);
  }

  // -- Whether it plays well
  const rings: Pt[][] = world.neighbourhoods.flatMap((n: any) => n.rings.map((r: number[]) => points(r))), within = (p: { x: number; y: number }) => rings.some((r) => insideRing([p.x, p.y], r));
  const ways = lines.filter((l) => l.kind === "foot" || l.kind === "car").map((l) => l.line), rounds = 16;
  let placed = 0, outside = 0, unreachable = 0, never = 0, played = 0, same = 0, bought = 0, still = 0, swims = 0, steps = 0, warnedLate = 0; const warnings: number[] = [], lonely: string[] = [];
  for (let i = 0; i < rounds; i++) for (const role of ["rascal", "patrol"] as const) {
    const start = snapToWay(homes[Math.floor((i + 0.5) * homes.length / rounds)], ways);
    const sim: any = new Sim(map, { centre: { x: start.x, y: start.y }, humans: [{ id: "me", name: "Me", role, wish: true }] }, dice(i * 2 + 1)), me = sim.actor("me");
    const reach = (p: any) => map.nav.route(map.nav.nearest(me.pos.x, me.pos.y, map.open), map.nav.nearest(p.x, p.y, map.open));
    for (const p of [...sim.state.pickups, ...sim.state.spots]) { placed++; if (!within(p)) outside++; if (!reach(p) || map.water.at(p.x, p.y)) unreachable++; }
    const mind: any = { goal: "patrol", path: [], think: 9, until: 0, cool: 0, target: null, seen: null, noticed: 0, run: false }, first = JSON.stringify(sim.state.pickups);
    let met = false, seen = -1, spots: any[] = [];
    for (let t = 0; !sim.state.over; t += 0.05) {
      // Somebody who strolls about and takes no notice: the hardest case for a chase and for a warning.
      if (role === "rascal" && !me.carrying && !me.pending && sim.random() < 0.004) {
        const back = { ...me.pos }; me.pos = { ...sim.state.pickups[0] }; me.money = 100;
        if (sim.buy("me", "small")) { bought++; if (spots.length && sim.state.spots.some((p: any) => spots.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 5))) same++; spots = sim.state.spots.map((p: any) => ({ ...p })); }
        me.pos = back;
      }
      me.brain = mind; mind.think = 9; if (!mind.path.length) sim.wander(me); sim.think(me, mind, 0.05); me.brain = null;
      for (const e of sim.tick(0.05)) {
        if (e.type === "spotted" && e.id === "me") { if (seen < 0) seen = t; }
        if (e.type === "caught" && e.id === "me") { warnings.push(t - seen); if (seen < 0 || t - seen < 1.5) warnedLate++; seen = -1; }
      }
      if (!me.tracks.length) seen = -1; else met = true;
      if (Math.round(t * 20) % 40 === 0) for (const a of sim.state.actors) if (a.brain) { steps++; if (map.water.at(a.pos.x, a.pos.y) && a.z - map.surface.ground(a.pos.x, a.pos.y) < 0.3) swims++; }
    }
    played++;
    if (!met) { never++; lonely.push(spot([start.x, start.y])); }
    if (JSON.stringify(sim.state.pickups) === first) still++;
  }
  few("dealers and launch spots outside the region", outside, placed, 0);
  few("dealers and launch spots nobody can reach", unreachable, placed, 0.01);
  few("rounds in which the dealers never moved", still, played, 0);
  few("purchases that brought the same launch spot", same, bought, 0.05);
  few("rounds without a single chase", never, played, 0.05, lonely);
  say(!warnings.length || middle(warnings) >= 2.5, "time from the warning to being caught, for somebody who does not even run", `${middle(warnings).toFixed(1)} s in the middle of ${warnings.length} catches`);
  few("catches without a fair warning", warnedLate, warnings.length, 0.08);
  few("moments in which a bot walks on water", swims, steps, 0.002);

  const wins = { patrol: 0, rascal: 0 }; let money = [0, 0], slow = 0, ticks = 0;
  for (let i = 0; i < 24; i++) {
    const [x, y] = homes[Math.floor((i + 0.5) * homes.length / 24)], sim = new Sim(map, { centre: { x, y }, humans: [] }, dice(1000 + i)), t0 = performance.now();
    while (!sim.state.over) { sim.tick(0.05); ticks++; }
    slow += performance.now() - t0;
    const r = standings(sim.state); if (r.winner) wins[r.winner]++; money = [money[0] + r.patrol / 24, money[1] + r.rascal / 24];
  }
  say(Math.min(wins.patrol, wins.rascal) >= 5, "both teams can win", `patrol ${wins.patrol}, rascals ${wins.rascal}, on average €${Math.round(money[0])} and €${Math.round(money[1])}`);
  say(slow / ticks < 2, "the server keeps up", `${(slow / ticks).toFixed(2)} ms a step`);
  console.log(`     ${((performance.now() - started) / 1000).toFixed(0)} s, rounds of ${CONFIG.roundSeconds / 60} minutes`);
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync("data/regions").filter((id) => existsSync(`data/regions/${id}/world.json.gz`));
names.forEach(check);
if (process.argv.length === 2) {
  console.log("\n== the game itself");
  const read = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? read(`${dir}/${f.name}`) : [`${dir}/${f.name}`]));
  const named = read("template/game").filter((f) => /\.(ts|html)$/.test(f) && !f.endsWith(".test.ts")).filter((f) => readFileSync(f, "utf8").replace(/data-city="\w+"[^\n]*/g, "").split("\n").some((l) => /Meerhoven|Grasrijk|Eindhoven/.test(l)));
  say(!named.length, "no place names in the program, only in the maps", named.join(" ") || "none");
  if (existsSync("dist")) { const bytes = read("dist").reduce((s, f) => s + statSync(f).size, 0); say(bytes < 20e6 * names.length, "the game stays small", `${(bytes / 1e6).toFixed(1)} MB with ${names.length} maps`); }
}
console.log(wrong ? `\n${wrong} thing${wrong > 1 ? "s" : ""} to fix before this goes online` : "\nReady to go online");
process.exitCode = wrong ? 1 : 0;
