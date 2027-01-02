/**
 * Plays whole rounds the way a person with a phone does, in the real streets with everything that stands in them:
 * a thumb on a stick that only turns so fast, a look at the arrow now and then, a moment to react, and a tap that
 * comes a little late. Reports every place where such a player gets stuck and everything else that looks wrong.
 * With LAG=120 the round runs in a real room and this player is connected through the real online code, with that
 * many milliseconds on the way there and again on the way back, and now and then a hiccup.
 * Usage: [LAG=ms] [BIKE=1] [EXPLORE=1] [TUNE=json] tools/playtest.ts [region] [rounds] [part] [parts]
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Pt } from "../template/game/shared/places.ts";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const THREE = await import("three");
const { Scenery } = await import("../template/game/client/scene.ts");
const { Traffic } = await import("../template/game/client/traffic.ts");
const { toGameMap } = await import("../template/game/client/mapdata.ts");
const { points, roleOf } = await import("../template/game/client/world.ts");
const { snapToWay, insideRing } = await import("../template/game/shared/places.ts");
const { Sim } = await import("../template/game/shared/sim.ts");
const { CONFIG, celebrationSeconds } = await import("../template/game/shared/config.ts");
// Try other numbers without changing the game, for example TUNE='{"catchReward":60}'.
if (process.env.TUNE) Object.assign(CONFIG, JSON.parse(process.env.TUNE));
const { stickSpeed, stickTurn } = await import("../template/game/shared/stick.ts");
const { wayTo, wayOut } = await import("../template/game/client/guide.ts");
const { inFront } = await import("../template/game/shared/cover.ts");

const LAG = Number(process.env.LAG ?? 0);
const { Room } = await import("../template/game/shared/room.ts");
let now = 0;
/** A connection with a delay, on the clock of the simulation. */
class Wireless {
  readyState = 1; onopen: any; onmessage: any; onclose: any;
  static room: any; static way: { at: number; run: () => void }[] = [];
  private last = [0, 0]; private key: string | null = null;
  private send1(up: number, run: () => void) { const hiccup = Math.random() < 0.004 ? 0.6 : 0, at = Math.max(this.last[up], now + (LAG / 1000) * (0.8 + Math.random() * 0.5) + hiccup); this.last[up] = at; Wireless.way.push({ at, run }); }
  private wire = { send: (m: any) => { const text = JSON.stringify(m); this.send1(1, () => this.onmessage?.({ data: text })); }, close: () => {} };
  constructor() { queueMicrotask(() => this.onopen?.()); }
  send(text: string) { this.send1(0, () => { const m = JSON.parse(text); if (m.t === "hi") this.key = Wireless.room.join(this.wire, m); else if (m.t === "bye") Wireless.room.drop(this.key, this.wire, true); else if (this.key) Wireless.room.message(this.key, m); }); }
  close() { this.readyState = 3; }
  static pump() { for (let i = 0; i < this.way.length; i++) if (this.way[i].at <= now) { const [w] = this.way.splice(i--, 1); w.run(); } }
}
if (LAG) Object.assign(globalThis, { WebSocket: Wireless, location: { href: "http://game/", protocol: "http:" } });
const { OnlineRound } = LAG ? await import("../template/game/client/online.ts") : { OnlineRound: null as any };

const region = process.argv[2] ?? "meerhoven", rounds = Number(process.argv[3] ?? 20), part = Number(process.argv[4] ?? 0), parts = Number(process.argv[5] ?? 1), DT = 1 / 20;
const world = JSON.parse(gunzipSync(readFileSync(`data/regions/${region}/world.json.gz`)).toString()), map = toGameMap(world), scenery: any = new Scenery(world, "night");
while (scenery.buildNext(0, 0));
const chunks: any[] = Object.values(world.chunks), homes = chunks.flatMap((c) => c.buildings).filter((b) => b.n).map((b): Pt => [b.o[0] / 100, b.o[1] / 100]);
const lines = world.ways.filter((w: any) => w[0] === "foot" || w[0] === "car").map((w: any) => points(w[3]));
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const open = [...map.open].map((k) => map.nav.nodes[k]), found: Record<string, string[]> = {}, note = (what: string, x: number, y: number) => (found[what] ??= []).push(`${Math.round(x)},${Math.round(y)}`);
const sum = { rounds: 0, rascal: 0, patrol: 0, lit: 0, paid: 0, caught: 0, catches: 0, missed: 0, stuck: 0, metres: 0, chases: 0, lost: 0, carsOff: 0, cars: 0, firstBuy: [] as number[], noMoney: 0, corrections: 0, frames: 0, work: 0, slow: 0, slowest: 0, hunted: 0, shaken: 0, seized: 0, stacked: 0, passers: 0 };
const roads = new Map<string, Pt[][][]>();
/** Pavements and cycle paths run on across side streets; a car on one is fine when the road goes on before and behind it. */
const crossing = (m: any) => [1, -1].every((way) => [2, 4, 6, 8].some((d) => onRoad(m.x + Math.cos(m.heading) * d * way, m.y + Math.sin(m.heading) * d * way)));
const onRoad = (x: number, y: number) => { const s = world.chunkSize, k = `${Math.floor(x / s)},${Math.floor(y / s)}`; if (!roads.has(k)) roads.set(k, Object.keys(world.chunks[k]?.ground ?? {}).filter((g) => ["asphalt", "brickroad", "parking", "busway"].includes(roleOf(g))).flatMap((g) => world.chunks[k].ground[g].map((r: any) => r.map((q: any) => points(q))))); return roads.get(k)!.some((r) => insideRing([x, y], r[0]) && !r.slice(1).some((h) => insideRing([x, y], h))); };

for (let n = part; n < rounds; n += parts) {
  const role = n % 2 ? "patrol" as const : "rascal" as const, rand = dice(n * 7 + 5), home = homes[Math.floor(((n * 0.618034) % 1) * homes.length)], at = snapToWay(home, lines);
  let sim: any, room: any = null, jumped = 0; const put: Pt[] = [];
  if (LAG) {
    room = Wireless.room = new Room("play", map, [{ x: at.x, y: at.y }], () => {}, dice(n * 11 + 3)); Wireless.way = [];
    const joined = OnlineRound.connect(region, "play", { name: "Me", role, wish: { x: at.x, y: at.y } });
    for (let k = 0; k < 400 && !room.sim?.state.actors.some((a: any) => !a.bot); k++) { now += DT; Wireless.pump(); await null; }
    for (let k = 0; k < 40; k++) { now += DT; room.tick(DT); Wireless.pump(); await null; }
    sim = await joined;
  } else sim = new Sim(map, { centre: { x: at.x, y: at.y }, humans: [{ id: "me", name: "Me", role, wish: true }] }, dice(n * 11 + 3));
  const me = sim.actor("me");
  if (process.env.BIKE && !LAG) Object.assign(me, { hasBike: true, onBike: true }); // from the first second, to see what a bike does to the balance
  // Somebody who would rather explore: starts far from where the round takes place, and stays there.
  let hub = { x: at.x, y: at.y };
  if (process.env.EXPLORE && !LAG) { const away = open.filter(([x, y]) => { const d = Math.hypot(x - at.x, y - at.y); return d > 550 && d < 1100; }); if (away.length) { const [x, y] = away[Math.floor(rand() * away.length)]; hub = { x, y }; me.pos = { x, y }; } }
  let show = 0;
  if (LAG) sim.onParty = (_: unknown, kind: any, view: string) => { if (view === "full") show = celebrationSeconds(kind); };
  if (LAG) sim.onPut = ([x, y, z]: number[]) => { note("put back", p.x, p.y); jumped += Math.hypot(p.x - x, p.y - y); Object.assign(p, { x, y, z }); sum.corrections++; };
  /** Somewhere far from danger, as a person would pick it from the map. */
  const away = (danger: { x: number; y: number }[], least: number, most: number) => { let best = { x: p.x, y: p.y }, score = -1e9; for (let k = 0; k < 24; k++) { const q = open[Math.floor(rand() * open.length)], d = Math.hypot(q[0] - p.x, q[1] - p.y); if (d > most * 1.3) { k -= 0.98; continue; } const v = Math.min(...danger.map((o) => Math.hypot(o.x - q[0], o.y - q[1]))) - Math.max(0, least - d) * 3 - Math.max(0, d - most); if (v > score) { score = v; best = { x: q[0], y: q[1] }; } } return best; };
  const p = { x: me.pos.x, y: me.pos.y, z: map.surface.height(me.pos.x, me.pos.y, 10) ?? 0 };
  const traffic: any = n % 12 === part ? new Traffic(new THREE.Scene(), world, map, "night") : null;
  // How good this player is: how fast they react, how well they hold a line.
  const react = 0.25 + rand() * 0.45, shaky = 0.05 + rand() * 0.22;
  let waited = 0, hunting = false, trapped = 0, pressed = false; const trail: Pt[] = []; let yaw = rand() * 6.28, wobble = 0, path: Pt[] = [], goal = "", rethink = 0, still = 0, from = { ...p }, pen = { ...p }, press = -1, hold = 0, detour = 0, side = 1, coast = 0, armed = 0, fled = 0, freeAt = 0, bought = -1;
  for (let t = 0; !sim.state.over && t < 900; t += DT) {
    const began = performance.now();
    // While fireworks fill the screen the game stands still, for the player as well.
    if (LAG && show > 0) { show -= DT; now += DT; room.tick(DT); Wireless.pump(); await null; continue; }
    const chase = sim.tracked(me)[0], s = sim.state;
    // What does the arrow say?
    let to: { x: number; y: number } | null = null, run = true, name = "";
    if (role === "rascal") {
      if (chase || me.pending) { name = "away"; const o = me.pending?.origin ?? chase.pos; if (goal !== name || !path.length) fled = 0; if (!fled || rethink <= 0) { fled = 1; to = away([o, ...(chase ? [chase.pos] : [])], 100, 210); } }
      else { const list = me.carrying ? me.spots : s.pickups; to = !list.length ? null : list.reduce((a: any, b: any) => (Math.hypot(a.x - p.x, a.y - p.y) <= Math.hypot(b.x - p.x, b.y - p.y) ? a : b)); name = me.carrying ? "spot" : "dealer"; run = !me.carrying || rand() < 0.5; }
    } else if (chase) { to = chase.pos; name = "chase"; }
    else if (s.alerts.length) { to = s.alerts.at(-1).at; name = "alert"; }
    else { name = "look"; if (!path.length) { const a = rand() * 6.28; to = { x: hub.x + Math.cos(a) * 170 * rand(), y: hub.y + Math.sin(a) * 170 * rand() }; } run = false; }
    rethink -= DT;
    if (to && (name !== goal || rethink <= 0 || !path.length)) {
      if (name !== goal) freeAt = t + react;
      goal = name; rethink = name === "chase" ? 0.7 : name === "away" ? 4 : 6;
      const a = map.entry(p.x, p.y), b = map.entry(to.x, to.y), open = map.free([p.x, p.y], map.nav.nodes[a]);
      // With water or a fence in between, a person goes back the way they came until a path is in sight.
      const back = trail.findLastIndex((q) => map.free(q, map.nav.nodes[map.entry(...q)]));
      // Nobody runs towards the red dot.
      const foes = name === "away" ? sim.tracked(me).map((o: any) => ({ ...o.pos })) : [], shy = foes.length ? ([x, y]: Pt) => foes.reduce((s: number, v: any) => s + Math.max(0, 45 - Math.hypot(v.x - x, v.y - y)) * 4, 0) : undefined;
      path = open || back < 0 ? map.nav.route(a, b, shy) ?? [] : [...trail.slice(back).reverse(), ...(map.nav.route(map.entry(...trail[back]), b) ?? [])];
      if (!open && back >= 0) { rethink = 9; }
      // Along the street one is on, as the arrow in the game shows it.
      const street = name === "away" || name === "chase" ? [] : wayTo(map, p, to); if (street.length) path = street;
      // In a garden one looks for the gate, whatever one was doing.
      else if (!open) { const out = wayOut(map, p), last = out.at(-1); if (last) { path = [...out, ...(map.nav.route(map.entry(...last), b, shy) ?? [])]; rethink = 9; } }
      const [q, r] = path; if (open && q && r && Math.hypot(r[0] - p.x, r[1] - p.y) < Math.hypot(r[0] - q[0], r[1] - q[1]) && map.free([p.x, p.y], r)) path.shift();
      { const end = path.at(-1) ?? [p.x, p.y]; if (map.free(end as Pt, [to.x, to.y]) && Math.hypot(to.x - end[0], to.y - end[1]) < 28) path.push([to.x, to.y]); }
      if (name === "chase" && Math.hypot(to.x - p.x, to.y - p.y) < 22 && map.free([p.x, p.y], [to.x, to.y])) path = [[to.x, to.y]];
    }
    while (path.length > 1 && Math.hypot(path[0][0] - p.x, path[0][1] - p.y) < 2.2) path.shift();
    const next = path[0], near = next && Math.hypot(next[0] - p.x, next[1] - p.y);
    // The thumb: push where the next corner is, never quite straight.
    wobble += (rand() - 0.5) * shaky; wobble *= 0.94;
    let push = 0, x = 0, y = 0;
    const doing = role === "rascal" && ((me.carrying && sim.spotNear(me) && !chase) || (!me.carrying && !me.pending && !chase && sim.dealerNear(me)));
    if (next && t > freeAt && !doing && (near! > 0.9 || path.length > 1)) {
      let turn = Math.atan2(-(next[0] - p.x), next[1] - p.y) - yaw + wobble + (detour > 0 ? side * 1.25 : 0); turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      push = run && (path.length > 1 || near! > 6 || name === "chase" || name === "away") ? 1 : 0.5; if (path.length === 1 && near! < 1.6 && name !== "chase") { path = []; push = 0; } x = -Math.sin(turn) * push; y = Math.cos(turn) * push;
      if (name === "chase" && press >= 0 && coast <= 0) { push = 0; x = y = 0; }
    }
    detour -= DT;
    if (coast > 0) { coast -= DT; push = 1; x = 0; y = 1; if (chase) { const g = Math.atan2(-(chase.pos.x - p.x), chase.pos.y - p.y) - yaw, by = Math.atan2(Math.sin(g), Math.cos(g)); yaw += Math.sign(by) * Math.min(Math.abs(by), 4 * DT); } }
    yaw += stickTurn(x) * DT;
    const speed = me.penalty > 0 ? stickSpeed(push, { walk: CONFIG.walkSpeed, run: CONFIG.walkSpeed }) : stickSpeed(push, { walk: CONFIG.walkSpeed, run: Math.max(CONFIG.walkSpeed, sim.topSpeed(me)) }), len = Math.hypot(x, y) || 1, sin = Math.sin(yaw), cos = Math.cos(yaw), steps = Math.max(1, Math.ceil((speed * DT) / 0.2)), was = { ...p };
    for (let i = 0; i < steps; i++) {
      map.surface.step(p, (((x / len) * cos - (y / len) * sin) * speed * DT) / steps, (((x / len) * sin + (y / len) * cos) * speed * DT) / steps, (q) => scenery.obstacles.resolve(q, 0.35));
    }
    sum.metres += Math.hypot(p.x - was.x, p.y - was.y);
    sim.move("me", p.x, p.y, p.z, speed, yaw);
    if (!trail.length || Math.hypot(trail.at(-1)![0] - p.x, trail.at(-1)![1] - p.y) > 2.5) { trail.push([p.x, p.y]); if (trail.length > 90) trail.shift(); }
    // Stuck: pushing for three seconds without getting anywhere. A person then tries to go round it.
    if (speed > 1) { still += DT; if (Math.hypot(p.x - from.x, p.y - from.y) > 2.5) { still = 0; from = { ...p }; } else if (still > 3) { detour = 1.6; side = -side; still = 1.2; if (!(sum as any)[`k${n}`]) (sum as any)[`k${n}`] = 0; if (++(sum as any)[`k${n}`] % 4 === 0) { sum.stuck++; note("stuck", p.x, p.y); if (Math.hypot(p.x - pen.x, p.y - pen.y) < 9) { if (++trapped === 3) note("trapped", p.x, p.y); } else { trapped = 0; pen = { ...p }; } } } } else { still = 0; from = { ...p }; }
    if (map.water.at(p.x, p.y) && p.z - map.surface.ground(p.x, p.y) < 0.3) note("walking on water", p.x, p.y);
    // The other thumb.
    if (role === "rascal") {
      if (!me.carrying && doing && speed < 0.5 && (hold += DT) > react + 0.8) { hold = 0; const kinds = (["large", "medium", "small"] as const).filter((k) => me.money >= (k === "small" ? 0 : CONFIG.fireworks[k].price)); if (sim.buy("me", kinds[Math.floor(rand() * kinds.length)])) { if (bought < 0) sum.firstBuy.push(t); bought = t; path = []; } }
      if (me.carrying) { /* Nobody lights under the eyes of the patrol, but nobody waits for ever either. */ const watched = me.igniting === null && sim.state.actors.some((o: any) => o.role === "patrol" && Math.hypot(o.pos.x - p.x, o.pos.y - p.y) < 30 && (sim.aware ? sim.aware(o, me) && sim.inView(o, me) : inFront(o.pos, o.yaw, me.pos))); waited = watched ? waited + DT : 0; const want = doing && speed < 0.5 && (!watched || waited > 15); if (want) hold += DT; else if (!doing) hold = 0; const down = want && hold > react; if (down !== pressed) { pressed = down; sim.hold("me", down); } }
    } else {
      const reach = sim.catchable(me), prey = chase && Math.hypot(chase.pos.x - p.x, chase.pos.y - p.y);
      if (chase && press < 0 && armed <= 0 && (reach ? sim.suspects(me, reach) : prey < 5)) { press = react; coast = 1.6; }
      if (press >= 0 && (press -= DT) < 0) { if (sim.catchable(me) && sim.suspects(me, sim.catchable(me))) sim.catch("me"); else { armed = CONFIG.catchEarly; sum.missed++; } }
      if (armed > 0) { armed -= DT; const r = sim.catchable(me); if (r && (r.carrying || sim.suspects(me, r))) { sim.catch("me"); armed = 0; } }
    }
    if (LAG) { now += DT; room.tick(DT); Wireless.pump(); if (Math.round(t * 20) % 40 === 0) await null; }
    for (const e of sim.tick(DT)) {
      if (e.type === "launched" && e.id === "me") { sum.lit++; path = []; }
      if (e.type === "escaped" && e.id === "me") sum.paid++;
      if (e.type === "caught" && e.id === "me") { sum.caught++; path = []; }
      if (e.type === "caught" && e.by === "me") sum.catches++;
      if (e.type === "caught" && e.id === "me" && hunting) { sum.seized++; hunting = false; }
      if (e.type === "spotted" && (e.id === "me" || e.by === "me")) sum.chases++;
    }
    // Every time somebody is after this rascal: did they get away or not?
    if (role === "rascal") { const after = sim.tracked(me).length > 0; if (after && !hunting) { hunting = true; sum.hunted++; } else if (!after && hunting) { hunting = false; sum.shaken++; } }
    if (traffic && t < 90) {
      traffic.update(DT, p);
      // People in one and the same place: they once piled up behind a player who stood still.
      if (Math.round(t * 20) % 20 === 0) for (const kind of ["foot", "bike"]) { const l = traffic.movers[kind].filter((m: any) => m.x < 1e8 && !Number.isNaN(m.heading)); l.forEach((a: any, i: number) => { sum.passers++; if (l.some((b: any, j: number) => j > i && Math.hypot(a.x - b.x, a.y - b.y) < 0.35 && Math.cos(a.heading - b.heading) > 0.3)) { sum.stacked++; note("people in one place", a.x, a.y); } }); }
      if (Math.round(t * 20) % 20 === 0) for (const m of traffic.movers.car) if (m.x < 1e8 && !Number.isNaN(m.heading) && m.now > 1) { sum.cars += m.now; if (!onRoad(m.x, m.y) && !crossing(m)) { sum.carsOff += m.now; /* in metres: who carefully crosses a pavement is there for longer */ note("car beside the road", m.x, m.y); } if (!map.walls.clear([m.x - Math.cos(m.heading) * 1.8, m.y - Math.sin(m.heading) * 1.8], [m.x + Math.cos(m.heading) * 1.8, m.y + Math.sin(m.heading) * 1.8])) note("car in a wall", m.x, m.y); }
    }
    if (traffic) { const ms = performance.now() - began; sum.frames++; sum.work += ms; if (ms > 8 && t > 5) sum.slow++; if (t > 5) sum.slowest = Math.max(sum.slowest, ms); }
    if (t > 240 && role === "rascal" && bought < 0 && !(found as any)[`x${n}`]) { note("no fireworks after four minutes", p.x, p.y); bought = 0; }
  }
  (sum as any).jumped = ((sum as any).jumped ?? 0) + jumped;
  sum.rounds++; sum[role] += me.earned; if (!me.earned) sum.noMoney++;
}
for (const k of Object.keys(sum)) if (/^k\d+$/.test(k)) delete (sum as any)[k];
sum.cars = Math.round(sum.cars); sum.carsOff = Math.round(sum.carsOff);
console.log(JSON.stringify({ sum, found }));
