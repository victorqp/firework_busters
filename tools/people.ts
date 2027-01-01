/**
 * Is it fair, and is it fun? Simulated people with different skill play whole rounds together with bots, in the real streets.
 * For every line-up it prints who wins, what each person earns, how often they succeed (a catch, or fireworks paid out),
 * what share of their tries that is, and how many rounds end empty-handed. Money alone hides a role that fails nearly always.
 *
 * Usage: HUMANS='[[1,0],[0,1],[3,3]]' TUNE='{"catchReach":2.5}' SEED=500 tools/people.ts [region] [rounds]
 * HUMANS lists line-ups as [patrol, rascals]; TUNE tries other numbers from config.ts; another SEED gives other rounds.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Pt } from "../template/game/shared/places.ts";

const ctx: any = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? () => ({ data: [] }) : k === "measureText" ? () => ({ width: 9 }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ getContext: () => ctx, width: 0, height: 0 }) };
const THREE = await import("three");
const Traffic: any = null;
const { Scenery } = await import("../template/game/client/scene.ts");
const { toGameMap } = await import("../template/game/client/mapdata.ts");
const { points, roleOf } = await import("../template/game/client/world.ts");
const { snapToWay, insideRing } = await import("../template/game/shared/places.ts");
const { Sim, standings } = await import("../template/game/shared/sim.ts");
const { CONFIG, celebrationSeconds } = await import("../template/game/shared/config.ts");
// Try other numbers without changing the game, for example TUNE='{"catchReward":60}'.
// Nested, so that one number of a group can be tried without repeating the others.
const merge = (to: any, from: any) => { for (const [k, v] of Object.entries(from)) { if (!(k in to)) throw new Error(`no such number: ${k}`); if (v && typeof v === "object") merge(to[k], v); else to[k] = v; } };
if (process.env.TUNE) merge(CONFIG, JSON.parse(process.env.TUNE));
const SEED = Number(process.env.SEED ?? 0);
const { stickSpeed, stickTurn } = await import("../template/game/shared/stick.ts");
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

let sim: any, events: any[] = [], gaps: Record<string, number[]> = {};
const room: any = null, put: Pt[] = [];
function* human(id: string, role: "patrol" | "rascal", at: { x: number; y: number }, rand: () => number, n: number): Generator<void> {
  const me = sim.actor(id);
  if (process.env.BIKE && !LAG) Object.assign(me, { hasBike: true, onBike: true }); // from the first second, to see what a bike does to the balance
  // Somebody who would rather explore: starts far from where the round takes place, and stays there.
  let hub = { x: at.x, y: at.y };
  if (process.env.EXPLORE && !LAG) { const away = open.filter(([x, y]) => { const d = Math.hypot(x - at.x, y - at.y); return d > 550 && d < 1100; }); if (away.length) { const [x, y] = away[Math.floor(rand() * away.length)]; hub = { x, y }; me.pos = { x, y }; } }
  let show = 0;
  /** Somewhere far from danger, as a person would pick it from the map. */
  const away = (danger: { x: number; y: number }[], least: number, most: number) => { let best = { x: p.x, y: p.y }, score = -1e9; for (let k = 0; k < 24; k++) { const q = open[Math.floor(rand() * open.length)], d = Math.hypot(q[0] - p.x, q[1] - p.y); if (d > most * 1.3) { k -= 0.98; continue; } const v = Math.min(...danger.map((o) => Math.hypot(o.x - q[0], o.y - q[1]))) - Math.max(0, least - d) * 3 - Math.max(0, d - most); if (v > score) { score = v; best = { x: q[0], y: q[1] }; } } return best; };
  const p = { x: me.pos.x, y: me.pos.y, z: map.surface.height(me.pos.x, me.pos.y, 10) ?? 0 };
  const traffic: any = false ? new Traffic(new THREE.Scene(), world, map, "night") : null;
  // How good this player is: how fast they react, how well they hold a line.
  const react = 0.25 + rand() * 0.45, shaky = 0.05 + rand() * 0.22;
  let waited = 0, hunting = false, trapped = 0, pressed = false; const trail: Pt[] = []; let yaw = rand() * 6.28, wobble = 0, path: Pt[] = [], goal = "", rethink = 0, still = 0, from = { ...p }, pen = { ...p }, press = -1, hold = 0, detour = 0, side = 1, coast = 0, armed = 0, fled = 0, freeAt = 0, bought = -1;
  for (let t = 0; !sim.state.over && t < 900; t += DT) {
    const began = performance.now();
    // While fireworks fill the screen the game stands still, for the player as well.
    const chase = sim.tracked(me)[0], s = sim.state;
    // What does the arrow say?
    let to: { x: number; y: number } | null = null, run = true, name = "";
    if (role === "rascal") {
      if (chase || me.pending) { name = "away"; const o = me.pending?.origin ?? chase.pos; if (goal !== name || !path.length) fled = 0; if (!fled || rethink <= 0) { fled = 1; to = away([o, ...(chase ? [chase.pos] : [])], 100, 210); } }
      else { const list = me.carrying ? me.spots : s.pickups; to = list.reduce((a: any, b: any) => (Math.hypot(a.x - p.x, a.y - p.y) <= Math.hypot(b.x - p.x, b.y - p.y) ? a : b)); name = me.carrying ? "spot" : "dealer"; run = !me.carrying || rand() < 0.5; }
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
    sim.move(id, p.x, p.y, p.z, speed, yaw);
    if (!trail.length || Math.hypot(trail.at(-1)![0] - p.x, trail.at(-1)![1] - p.y) > 2.5) { trail.push([p.x, p.y]); if (trail.length > 90) trail.shift(); }
    // Stuck: pushing for three seconds without getting anywhere. A person then tries to go round it.
    if (speed > 1) { still += DT; if (Math.hypot(p.x - from.x, p.y - from.y) > 2.5) { still = 0; from = { ...p }; } else if (still > 3) { detour = 1.6; side = -side; still = 1.2; if (!(sum as any)[`k${n}`]) (sum as any)[`k${n}`] = 0; if (++(sum as any)[`k${n}`] % 4 === 0) { sum.stuck++; note("stuck", p.x, p.y); if (Math.hypot(p.x - pen.x, p.y - pen.y) < 9) { if (++trapped === 3) note("trapped", p.x, p.y); } else { trapped = 0; pen = { ...p }; } } } } else { still = 0; from = { ...p }; }
    if (map.water.at(p.x, p.y) && p.z - map.surface.ground(p.x, p.y) < 0.3) note("walking on water", p.x, p.y);
    // The other thumb.
    if (role === "rascal") {
      if (!me.carrying && doing && speed < 0.5 && (hold += DT) > react + 0.8) { hold = 0; const kinds = (["large", "medium", "small"] as const).filter((k) => me.money >= (k === "small" ? 0 : CONFIG.fireworks[k].price)); if (sim.buy(id, kinds[Math.floor(rand() * kinds.length)])) { if (bought < 0) sum.firstBuy.push(t); bought = t; path = []; } }
      if (me.carrying) { /* Nobody lights under the eyes of the patrol, but nobody waits for ever either. */ const watched = me.igniting === null && sim.state.actors.some((o: any) => o.role === "patrol" && Math.hypot(o.pos.x - p.x, o.pos.y - p.y) < 30 && (sim.aware ? sim.aware(o, me) && sim.inView(o, me) : inFront(o.pos, o.yaw, me.pos))); waited = watched ? waited + DT : 0; const want = doing && speed < 0.5 && (!watched || waited > 15); if (want) hold += DT; else if (!doing) hold = 0; const down = want && hold > react; if (down !== pressed) { pressed = down; sim.hold(id, down); } }
    } else {
      const reach = sim.catchable(me), prey = chase && Math.hypot(chase.pos.x - p.x, chase.pos.y - p.y);
      if (chase && press < 0 && armed <= 0 && (reach ? sim.suspects(me, reach) : prey < 5)) { press = react; coast = 1.6; }
      if (press >= 0 && (press -= DT) < 0) { if (sim.catchable(me) && sim.suspects(me, sim.catchable(me))) sim.catch(id); else { armed = CONFIG.catchEarly; sum.missed++; } }
      if (armed > 0) { armed -= DT; const r = sim.catchable(me); if (r && (r.carrying || sim.suspects(me, r))) { sim.catch(id); armed = 0; } }
    }
    yield;
    for (const e of events) {
      if (e.type === "launched" && e.id === id) { sum.lit++; path = []; }
      if (e.type === "escaped" && e.id === id) sum.paid++;
      if (e.type === "caught" && e.id === id) { sum.caught++; path = []; }
      if (e.type === "caught" && e.by === id) sum.catches++;
      if (e.type === "caught" && e.id === id && hunting) { sum.seized++; hunting = false; }
      if (e.type === "spotted" && (e.id === id || e.by === id)) sum.chases++;
      if (e.type === "spotted" && (e.id === id || e.by === id)) { gaps[id] ??= [0, 0]; gaps[id][1] = Math.max(gaps[id][1], t - gaps[id][0]); gaps[id][0] = t; }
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
  sum.rounds++; sum[role] += me.earned; if (!me.earned) sum.noMoney++;
}

class Count extends (Sim as any) {
  worth = 0; cost = 0;
  catch(id: string) { const me = (this as any), by = me.actor(id), t = me.catchable(by), v = t ? t.pending?.amount ?? (t.carrying ? CONFIG.fireworks[t.carrying as "small"].reward : 0) : 0, n = by.catches; super.catch(id); if (by.catches > n) this.worth += v; }
  buy(id: string, kind: any) { const p = (this as any).actor(id), was = p.money, ok = super.buy(id, kind); if (ok) this.cost += was - p.money; return ok; }
}
const SETS: [number, number][] = JSON.parse(process.env.HUMANS ?? "[[1,1],[2,2],[4,4]]"), h = rounds;
for (const [a, b] of SETS) {
  const won = { patrol: 0, rascal: 0 }, team = { patrol: 0, rascal: 0 }, earned = { patrol: 0, rascal: 0 }, low = { patrol: 0, rascal: 0 }, log: number[][] = [], wait = { patrol: 0, rascal: 0 }; let size = 0, extras = 0; const edge: number[] = []; /** What a person gets done in a round: chases begun and ended with a catch, or fireworks paid and lost. */ const when = { bought: 0, before: 0, after: 0, paid: 0 }; const did = { patrol: [] as [number, number][], rascal: [] as [number, number][] }; const chased = new Map<string, number>(), hit = new Set<string>(), lostC = { bot: 0, human: 0 }, freeC = { bot: 0, human: 0 }; const lone = { patrol: 0, rascal: 0 }, seenAll = { patrol: 0, rascal: 0 };
  for (let n = 0; n < rounds; n++) {
    const home = homes[Math.floor((((n + SEED) * 0.618034) % 1) * homes.length)], at = snapToWay(home, lines), c = { x: at.x, y: at.y };
    const who = [...Array.from({ length: a }, (_, i) => ({ id: `p${i}`, name: `P${i}`, role: "patrol" as const, wish: true })), ...Array.from({ length: b }, (_, i) => ({ id: `r${i}`, name: `R${i}`, role: "rascal" as const, wish: true }))];
    sim = new Count(map, { centre: c, humans: who }, dice((n + SEED) * 11 + 3)); size = sim.state.actors.length;
    const all = who.map((w, i) => human(w.id, w.role, c, dice((n + SEED) * 101 + i * 7 + 5), n));
    const tally = new Map<string, [number, number]>(who.map((x) => [x.id, [0, 0]]));
    for (let t = 0; !sim.state.over && t < 900; t += DT) { for (const g of all) g.next(); events = sim.tick(DT); for (const e of events as any[]) { if (e.type === "caught") when[e.confiscated === "reward" ? "after" : "before"]++; if (e.type === "escaped") when.paid++; if (e.type === "launched") when.bought++; if (e.type === "caught") { if (tally.has(e.by)) tally.get(e.by)![0]++; if (tally.has(e.id)) tally.get(e.id)![1]++; } if (e.type === "escaped" && tally.has(e.id)) tally.get(e.id)![0]++; if (e.type === "spotted" && tally.has(e.by)) tally.get(e.by)![1]++; } for (const x of sim.state.actors) if (x.role === "rascal") { const on = x.tracks.length > 0, k = x.bot ? "bot" : "human"; if (on && !chased.has(x.id)) chased.set(x.id, x.warnings + x.penalty * 100); else if (!on && chased.has(x.id)) { const caught = events.some((e: any) => e.type === "caught" && e.id === x.id) || hit.has(x.id); hit.delete(x.id); chased.delete(x.id); if (caught) lostC[k]++; else freeC[k]++; } if (events.some((e: any) => e.type === "caught" && e.id === x.id)) { if (chased.has(x.id)) hit.add(x.id); } }
      if (Math.round(t * 20) % 40 === 0) for (const x of sim.state.actors) { seenAll[x.role as "patrol"]++; if (!sim.state.actors.some((o: any) => o.role !== x.role && Math.hypot(o.pos.x - x.pos.x, o.pos.y - x.pos.y) < 190)) lone[x.role as "patrol"]++; } }
for (const w of who) { const g = gaps[w.id] ?? [0, 0]; wait[w.role] += Math.max(g[1], 600 - g[0]); } gaps = {}; extras += sim.state.actors.filter((x: any) => x.id.startsWith("extra")).length;
    const r = standings(sim.state), A = sim.state.actors, caught = A.filter((x: any) => x.role === "patrol").reduce((q: number, x: any) => q + x.catches, 0); team.patrol += r.patrol; team.rascal += r.rascal; if (r.winner) won[r.winner as "patrol"]++; edge.push((r.patrol - r.rascal) / Math.max(1, r.patrol + r.rascal)); log.push([caught, r.rascal, (sim as any).worth, (sim as any).cost]);
    for (const w of who) did[w.role].push(tally.get(w.id)!);
    for (const w of who) { const m = sim.actor(w.id); earned[w.role] += m.earned; if (CONFIG.startMoney + m.earned < CONFIG.bikePrice) low[w.role]++; }
  }
  const lead = edge.reduce((q, v) => q + v, 0) / rounds, spread = Math.sqrt(edge.reduce((q, v) => q + (v - lead) ** 2, 0) / rounds / Math.max(1, rounds - 1));
  console.log("JSON " + JSON.stringify({ region, name: process.env.NAME ?? "now", a, b, rounds, won: won.patrol, lost: won.rascal, edge: +lead.toFixed(3), se: +spread.toFixed(3), patrol: Math.round(a ? earned.patrol / h / a : 0), rascal: Math.round(b ? earned.rascal / h / b : 0), when: { "caught with fireworks in hand": when.before, lit: when.bought, "caught after lighting": when.after, "paid out": when.paid }, feel: Object.fromEntries((["patrol", "rascal"] as const).filter((k) => did[k].length).map((k) => { const d = did[k], won = d.reduce((q, v) => q + v[0], 0), other = d.reduce((q, v) => q + v[1], 0); return [k, { each: +(won / d.length).toFixed(2), rate: +(won / Math.max(1, k === "patrol" ? other : won + other)).toFixed(2), none: +(d.filter((v) => !v[0]).length / d.length).toFixed(2) }]; })), noBike: +((low.patrol + low.rascal) / h / (a + b)).toFixed(2) }));
  console.log(region.padEnd(10), (process.env.NAME ?? "now").padEnd(10), `${a} patrol + ${b} rascals of ${size}: wins ${won.patrol}:${won.rascal} | teams € ${Math.round(team.patrol / h)}:${Math.round(team.rascal / h)} | each human € ${a ? Math.round(earned.patrol / h / a) : "-"}:${b ? Math.round(earned.rascal / h / b) : "-"} | without opponent ${Math.round(100 * lone.patrol / seenAll.patrol)}%:${Math.round(100 * lone.rascal / seenAll.rascal)}% | gets away: bots ${Math.round(100 * freeC.bot / Math.max(1, freeC.bot + lostC.bot))}% of ${freeC.bot + lostC.bot}, people ${Math.round(100 * freeC.human / Math.max(1, freeC.human + lostC.human))}% of ${freeC.human + lostC.human} | longest wait ${Math.round(wait.patrol / h / (a || 1))}:${Math.round(wait.rascal / h / (b || 1))} s, extras ${(extras / h).toFixed(1)} | never a bike ${a ? Math.round((100 * low.patrol) / h / a) : 0}%:${b ? Math.round((100 * low.rascal) / h / b) : 0}%`);
  const share = (p: (v: number[]) => number, q: (v: number[]) => number) => Math.round((100 * log.reduce((n, v) => n + (p(v) > q(v) ? 1 : p(v) === q(v) ? 0.5 : 0), 0)) / log.length);
  const mean = (k: number) => Math.round(log.reduce((n, v) => n + v[k], 0) / log.length);
  console.log(`   patrol wins: €75 ${share((v) => v[0] * 75, (v) => v[1])}% | €75, cost counted ${share((v) => v[0] * 75, (v) => v[1] - v[3])}% | worth of the firework ${share((v) => v[2], (v) => v[1])}% | worth, cost counted ${share((v) => v[2], (v) => v[1] - v[3])}% || catches ${mean(0)}, rascals €${mean(1)}, worth €${mean(2)}, cost €${mean(3)}`);
}
