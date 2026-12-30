import { CONFIG, type Firework } from "./config.ts";
import { insideRing, type Pt } from "./places.ts";
import { Network } from "./roads.ts";
import * as rules from "./rules.ts";
import type { Player, Role, Vec } from "./rules.ts";
import { Surface, type DeckSegment } from "./surface.ts";
import { Walls } from "./walls.ts";

/** Everything about the map that the rules and the bots need. */
export interface GameMap { nav: Network; /** Crossings where dealers, launch spots and players may be placed. */ open: Set<number>; walls: Walls; surface: Surface }

interface Brain {
  goal: "idle" | "shop" | "carry" | "light" | "escape" | "flee" | "patrol" | "chase" | "alert";
  path: Pt[]; think: number; until: number; cool: number; target: string | null; seen: Vec | null; noticed: number; run: boolean;
}
export interface Actor extends Player {
  name: string; bot: boolean; z: number; yaw: number;
  /** 1 is fresh, 0 is out of breath; `tired` lasts until some of it is back. */
  stamina: number; tired: boolean;
  /** Everything won this round, which is what the leaderboard counts. */
  earned: number; catches: number; launches: number;
  /** Whether the light button is held. */
  hold: boolean;
  /** Seconds left in which nobody can catch this player again. */
  grace: number;
  brain: Brain | null;
}
export type GameEvent =
  | { type: "launched"; id: string; at: Vec; kind: Firework }
  | { type: "escaped"; id: string; amount: number }
  | { type: "caught"; by: string; id: string; confiscated: "firework" | "reward"; penalised: boolean }
  | { type: "wrong"; by: string; id: string }
  | { type: "report"; at: Vec }
  | { type: "over" };
export interface GameState {
  left: number; zone: Vec; actors: Actor[]; pickups: Vec[]; spots: Vec[];
  alerts: { at: Vec; left: number; kind: "launch" | "report" }[]; over: boolean;
}

const BOT_NAMES = ["Sven", "Fleur", "Daan", "Noor", "Bram", "Lotte", "Jip", "Saar", "Teun", "Mila", "Stijn", "Roos", "Guus", "Evi", "Koen", "Fenna", "Joep", "Isa", "Ruben", "Vera", "Thijs", "Lieke", "Max", "Tess", "Bas", "Nina", "Luuk", "Sofie", "Pim", "Anouk"];
const dist = rules.distance;
const newBrain = (): Brain => ({ goal: "idle", path: [], think: 0, until: 0, cool: 0, target: null, seen: null, noticed: 0, run: false });

/** Build the map data from a world file; coordinates in metres. Roads run on past `area`, but nothing is placed outside it. */
export function gameMap(ways: { kind: string; line: Pt[] }[], walls: [number, number, number, number][], decks: DeckSegment[], area: Pt[][] = []): GameMap {
  const nav = new Network(), surface = new Surface(decks), blocks = new Walls();
  for (const w of walls) blocks.add(...w);
  for (const { kind, line } of ways) if (kind !== "bus") nav.add(line, false, 0);
  const inside = (n: number) => !area.length || area.some((r) => insideRing(nav.nodes[n], r));
  return { nav, open: new Set([...nav.mainland()].filter(inside)), walls: blocks, surface };
}

/** One round: rules, places, timers and bots. Has no idea of screens or networks, so a server can run it too. */
export class Sim {
  state: GameState;
  private events: GameEvent[] = [];
  private nodes: number[] = [];

  constructor(private map: GameMap, setup: { centre: Vec; humans: { id: string; name: string; role: Role }[] } | { restore: GameState }, private random: () => number = Math.random) {
    if ("restore" in setup) {
      this.state = setup.restore;
      this.nodes = this.within(this.state.zone, CONFIG.zoneRadius);
      return;
    }
    const zone = this.settle(setup.centre);
    this.state = { left: CONFIG.roundSeconds, zone, actors: [], pickups: [], spots: [], alerts: [], over: false };
    this.nodes = this.within(zone, CONFIG.zoneRadius);
    for (let i = 0; i < CONFIG.pickups; i++) this.state.pickups.push(this.place(this.state.pickups, 110, 0));
    for (let i = 0; i < CONFIG.launchSpots; i++) this.state.spots.push(this.newSpot());
    for (const h of setup.humans) this.join(h.id, h.name, h.role, false);
    const count = (role: Role) => setup.humans.filter((h) => h.role === role).length;
    const bots = rules.botsNeeded({ patrol: count("patrol"), rascal: count("rascal") }, Math.PI * CONFIG.zoneRadius ** 2);
    const names = BOT_NAMES.filter((n) => !setup.humans.some((h) => h.name.toLowerCase() === n.toLowerCase())).sort(() => this.random() - 0.5);
    for (const role of ["patrol", "rascal"] as const) for (let i = 0; i < bots[role]; i++) this.join(`bot-${role}-${i}`, names.pop() ?? `Player ${i + 1}`, role, true);
  }

  private within(c: Vec, r: number) {
    const out: number[] = [];
    this.map.nav.nodes.forEach(([x, y], i) => { if (this.map.open.has(i) && Math.hypot(x - c.x, y - c.y) < r && this.map.surface.height(x, y, 10) === 0) out.push(i); });
    return out;
  }
  private vec(node: number): Vec { const [x, y] = this.map.nav.nodes[node]; return { x, y }; }
  private pick<T>(list: T[]): T { return list[Math.floor(this.random() * list.length)]; }

  /** Move the centre inwards when the wanted place has too few streets around it, such as at the edge of the map. */
  private settle(c: Vec): Vec {
    let zone = { ...c };
    for (let i = 0; i < 6; i++) {
      const nodes = this.within(zone, CONFIG.zoneRadius);
      if (nodes.length > 220) break;
      const all = this.within(zone, CONFIG.zoneRadius * (1.5 + i)).map((n) => this.vec(n));
      if (!all.length) continue;
      zone = { x: (zone.x + all.reduce((s, p) => s + p.x, 0) / all.length) / 2, y: (zone.y + all.reduce((s, p) => s + p.y, 0) / all.length) / 2 };
    }
    return zone;
  }

  /** A public spot with at least two ways out, away from the given places; `quiet` prefers distance from houses. */
  private place(others: Vec[], apart: number, quiet: number, ok: (p: Vec) => boolean = () => true): Vec {
    const good = this.nodes.filter((n) => this.map.nav.neighbours(n) >= 2);
    for (let gap = apart; gap > 5; gap *= 0.8) {
      let best: Vec | null = null, score = -1;
      for (let i = 0; i < 60; i++) {
        const p = this.vec(this.pick(good));
        if (others.some((o) => dist(o, p) < gap) || !ok(p)) continue;
        const free = this.map.walls.distance(p.x, p.y, 40);
        if (free < 4) continue; // not on somebody's doorstep
        const s = this.random() * 12 + Math.min(free, 40) * quiet;
        if (s > score) { score = s; best = p; }
      }
      if (best) return best;
      if (gap < apart * 0.5) ok = () => true;
    }
    return this.vec(this.pick(good));
  }
  private newSpot(): Vec {
    const { pickups, spots } = this.state;
    return this.place(spots, 90, 1, (p) => { const d = Math.min(...pickups.map((q) => dist(p, q))); return d > 110 && d < 330; });
  }

  join(id: string, name: string, role: Role, bot: boolean): Actor {
    // Teams start apart, and nobody starts next to a dealer or a launch spot.
    const foes = this.state.actors.filter((a) => a.role !== role).map((a) => a.pos);
    const pos = this.place([...foes, ...this.state.pickups, ...this.state.spots], 60, 0);
    const a: Actor = { ...rules.newPlayer(id, role, pos), name, bot, z: 0, yaw: this.random() * 6.28, stamina: 1, tired: false, earned: 0, catches: 0, launches: 0, hold: false, grace: 0, brain: bot ? newBrain() : null };
    this.state.actors.push(a);
    return a;
  }

  nameOf(id: string) { return this.actor(id)?.name ?? "Somebody"; }
  board() { return standings(this.state); }
  actor(id: string) { return this.state.actors.find((a) => a.id === id)!; }

  /** Whether one actor currently recognises another, which decides about name tags. */
  sees(viewer: Actor, target: Actor): boolean {
    if (dist(viewer.pos, target.pos) > CONFIG.recognise.ally) return false;
    return rules.recognises(viewer, target, this.map.walls.clear([viewer.pos.x, viewer.pos.y], [target.pos.x, target.pos.y]));
  }
  /** Whether the viewer can tell that a recognised rascal is up to something. */
  suspects(viewer: Actor, target: Actor): boolean {
    return target.role === "rascal" && target.grace <= 0 && this.sees(viewer, target)
      && (target.igniting !== null || Boolean(target.pending) || (Boolean(target.carrying) && dist(viewer.pos, target.pos) < CONFIG.carryVisible));
  }
  topSpeed(a: Actor) { return a.onBike ? CONFIG.bikeSpeed : a.penalty > 0 ? CONFIG.walkSpeed : a.tired ? CONFIG.tiredSpeed : CONFIG.runSpeed; }
  dealerNear(a: Actor) { return this.state.pickups.some((p) => dist(p, a.pos) < CONFIG.buyRange); }
  spotNear(a: Actor) { return this.state.spots.some((p) => dist(p, a.pos) < CONFIG.igniteRange); }

  /** Position of a human, as reported by the client. */
  move(id: string, x: number, y: number, z: number, speed: number, yaw: number) { Object.assign(this.actor(id), { pos: { x, y }, z, speed, yaw }); }
  buy(id: string, kind: Firework) { const a = this.actor(id); return this.dealerNear(a) && rules.buyFirework(a, kind); }
  hold(id: string, on: boolean) { this.actor(id).hold = on; }
  /** Buy a bike the first time, get on or off after that. */
  bike(id: string): boolean {
    const a = this.actor(id);
    if (a.penalty > 0 || a.igniting !== null) return false;
    if (!a.hasBike) return rules.buyBike(a);
    a.onBike = !a.onBike;
    return true;
  }

  /** Who a catch would hit: guilty rascals first, then the nearest. */
  catchable(by: Actor): Actor | null {
    const near = this.state.actors.filter((a) => a.role === "rascal" && a.penalty <= 0 && a.grace <= 0 && dist(a.pos, by.pos) <= CONFIG.catchRange && Math.abs(a.z - by.z) < 1.5);
    return near.sort((a, b) => Number(guilty(b)) - Number(guilty(a)) || dist(a.pos, by.pos) - dist(b.pos, by.pos))[0] ?? null;
  }
  catch(id: string): void {
    const by = this.actor(id), target = this.catchable(by);
    if (!target) return;
    const r = rules.attemptCatch(by, target);
    if (r.ok) {
      by.catches++;
      by.earned += CONFIG.catchReward;
      target.hold = false;
      target.grace = CONFIG.graceSeconds;
      if (target.brain) Object.assign(target.brain, { goal: "idle", path: [], until: 0, think: 1.5 });
      if (r.penalised) target.onBike = false;
      this.events.push({ type: "caught", by: id, id: target.id, confiscated: r.confiscated, penalised: r.penalised });
    } else if (r.reason === "innocent") this.events.push({ type: "wrong", by: id, id: target.id });
  }

  tick(dt: number): GameEvent[] {
    const s = this.state;
    if (s.over) return [];
    s.left -= dt;
    s.alerts = s.alerts.filter((a) => (a.left -= dt) > 0);
    for (const a of s.actors) {
      a.grace = Math.max(0, a.grace - dt);
      if (a.brain) this.think(a, a.brain, dt);
      const running = a.speed > CONFIG.disguiseMaxSpeed && !a.onBike;
      a.stamina = Math.max(0, Math.min(1, a.stamina + (running ? -dt / CONFIG.stamina[a.role] * (a.tired ? 0 : 1) : dt / CONFIG.restSeconds)));
      if (a.stamina <= 0) a.tired = true; else if (a.stamina > 0.3) a.tired = false;
      if (a.role === "rascal") this.light(a, dt);
    }
    if (s.left <= 0) {
      s.left = 0;
      s.over = true;
      this.events.push({ type: "over" });
    }
    return this.events.splice(0);
  }

  private light(a: Actor, dt: number) {
    if (a.igniting === null && a.hold && this.spotNear(a) && a.speed < 0.5) rules.startIgniting(a);
    // Letting go, walking off or getting on a bike puts the fuse out.
    if (a.igniting !== null && (!a.hold || !this.spotNear(a) || a.speed > 0.5 || a.onBike)) rules.cancelIgniting(a);
    const kind = a.carrying, before = a.pending?.amount ?? 0, what = rules.tick(a, dt);
    if (a.igniting !== null && this.random() < CONFIG.reportChance * dt) {
      const at = { x: a.pos.x + (this.random() - 0.5) * CONFIG.reportBlur, y: a.pos.y + (this.random() - 0.5) * CONFIG.reportBlur };
      this.alert(at, "report");
      this.events.push({ type: "report", at });
    }
    if (what === "launched" && kind) {
      a.launches++;
      a.hold = false;
      const { spots } = this.state, used = spots.findIndex((p) => dist(p, a.pos) < CONFIG.igniteRange);
      if (used >= 0) { spots.splice(used, 1); spots.push(this.newSpot()); }
      this.alert({ ...a.pos }, "launch");
      this.events.push({ type: "launched", id: a.id, at: { ...a.pos }, kind });
    }
    if (what === "escaped") {
      a.earned += before;
      this.events.push({ type: "escaped", id: a.id, amount: before });
    }
  }

  /** Put a human in the round in place of a bot. Null when that team is full. */
  addHuman(id: string, name: string, role: Role, wish: Vec | null): Actor | null {
    const { actors } = this.state, other = role === "patrol" ? "rascal" : "patrol";
    const bots = actors.filter((a) => a.bot && a.role === role);
    if (bots.length) {
      // Rather one that is not in the middle of something.
      const out = bots.find((b) => !guilty(b) && b.brain?.goal !== "chase") ?? bots[0];
      actors.splice(actors.indexOf(out), 1);
    } else if (actors.filter((a) => a.role === role).length >= CONFIG.maxPerRole) return null;
    const a = this.join(id, name, role, false);
    if (!bots.length) this.addBot(other);
    const near = [...this.state.pickups, ...this.state.spots, ...actors.filter((o) => o.role !== role).map((o) => o.pos)];
    if (wish && dist(wish, this.state.zone) < CONFIG.zoneRadius * 1.2 && !near.some((p) => dist(p, wish) < 60)) a.pos = { ...wish };
    a.z = this.map.surface.height(a.pos.x, a.pos.y, 0) ?? 0;
    return a;
  }

  private addBot(role: Role) {
    const names = BOT_NAMES.filter((n) => !this.state.actors.some((a) => a.name.toLowerCase() === n.toLowerCase()));
    return this.join(`bot-${role}-${Math.floor(this.random() * 1e9)}`, names.length ? this.pick(names) : "Player", role, true);
  }

  /** A human left: a bot takes over the money and place, so the teams stay equal. */
  removeHuman(id: string) {
    const a = this.actor(id);
    if (!a) return;
    const { actors } = this.state, team = actors.filter((o) => o.role === a.role).length, others = actors.length - team;
    if (team > others) { actors.splice(actors.indexOf(a), 1); return; }
    const names = BOT_NAMES.filter((n) => !actors.some((o) => o.name === n));
    Object.assign(a, { id: `bot-${a.role}-${Math.floor(this.random() * 1e9)}`, name: names.length ? this.pick(names) : "Player", bot: true, hold: false, brain: newBrain() });
  }

  /** Whether the way between two actors is free, whoever they are. */
  inView(a: Actor, b: Actor) { return this.map.walls.clear([a.pos.x, a.pos.y], [b.pos.x, b.pos.y]); }

  private alert(at: Vec, kind: "launch" | "report") {
    this.state.alerts.push({ at, left: 60, kind });
    // The closest free bots go and look.
    this.state.actors.filter((a) => a.brain && a.role === "patrol" && a.brain.goal !== "chase").sort((a, b) => dist(a.pos, at) - dist(b.pos, at))
      .slice(0, kind === "launch" ? 3 : 2).forEach((a) => { if (dist(a.pos, at) < 340) { Object.assign(a.brain!, { goal: "alert", until: 35, seen: { ...at }, run: true }); this.go(a, at); } });
  }

  // Bots. They only use what a player in their place could see.

  private go(a: Actor, to: Vec, avoid: Vec[] = []) {
    const { nav, open } = this.map;
    a.brain!.path = nav.route(nav.nearest(a.pos.x, a.pos.y, open), nav.nearest(to.x, to.y, open), avoid.length ? ([x, y]) => avoid.reduce((s, v) => s + Math.max(0, 45 - Math.hypot(v.x - x, v.y - y)) * 4, 0) : undefined) ?? [];
  }
  private wander(a: Actor, centre = this.state.zone, radius: number = CONFIG.zoneRadius) {
    const near = this.nodes.filter((n) => dist(this.vec(n), centre) < radius);
    this.go(a, this.vec(this.pick(near.length ? near : this.nodes)));
  }

  private think(a: Actor, b: Brain, dt: number) {
    b.cool -= dt;
    b.until -= dt;
    if (a.penalty > 0) { a.speed = 0; return; }
    if ((b.think -= dt) <= 0) {
      b.think = 0.25 + this.random() * 0.15;
      if (a.role === "rascal") this.rascal(a, b); else this.patrol(a, b);
    }
    if (b.goal === "light") { a.speed = 0; return; }
    const target = b.goal === "chase" && b.target ? this.actor(b.target) : null;
    const speed = b.run ? Math.min(this.topSpeed(a), CONFIG.runSpeed * (a.role === "patrol" ? 0.97 : 0.95)) : CONFIG.walkSpeed * (0.9 + (a.name.length % 5) * 0.06);
    if (target && b.seen && dist(a.pos, target.pos) < 25 && this.map.walls.clear([a.pos.x, a.pos.y], [target.pos.x, target.pos.y])) {
      this.step(a, target.pos, speed, dt);
      if (b.cool <= 0 && dist(a.pos, target.pos) <= CONFIG.catchRange && Math.abs(a.z - target.z) < 1.5) { b.cool = 1.2; this.catch(a.id); }
      return;
    }
    while (b.path.length && Math.hypot(b.path[0][0] - a.pos.x, b.path[0][1] - a.pos.y) < 0.6) b.path.shift();
    if (b.path.length) this.step(a, { x: b.path[0][0], y: b.path[0][1] }, speed, dt); else a.speed = 0;
  }

  private step(a: Actor, to: Vec, speed: number, dt: number) {
    const d = dist(a.pos, to), k = Math.min(1, (speed * dt) / (d || 1));
    a.yaw = Math.atan2(-(to.x - a.pos.x), to.y - a.pos.y);
    a.pos = { x: a.pos.x + (to.x - a.pos.x) * k, y: a.pos.y + (to.y - a.pos.y) * k };
    if (a.brain!.goal === "chase") this.map.walls.resolve(a.pos, 0.3);
    a.z = this.map.surface.height(a.pos.x, a.pos.y, a.z) ?? a.z;
    a.speed = speed;
  }

  private rascal(a: Actor, b: Brain) {
    const { state } = this, foes = state.actors.filter((o) => o.role === "patrol" && this.sees(a, o));
    const threats = foes.filter((o) => dist(o.pos, a.pos) < 8 || (o.speed > CONFIG.disguiseMaxSpeed && dist(o.pos, a.pos) < 32));
    if (guilty(a) && threats.length && b.goal !== "flee") {
      Object.assign(b, { goal: "flee", until: 7, run: true });
      a.hold = false;
      this.go(a, this.away(a.pos, threats.map((t) => t.pos), 90, 190), threats.map((t) => t.pos));
      return;
    }
    if (b.goal === "flee" && b.until > 0 && b.path.length) return;
    const quiet = !foes.length;
    if (a.pending) {
      if (b.goal !== "escape" || !b.path.length) { b.goal = "escape"; this.go(a, this.away(a.pos, [a.pending.origin, ...foes.map((f) => f.pos)], CONFIG.escapeRadius + 15, 200)); }
      b.run = threats.length > 0 || dist(a.pos, a.pending.origin) < 45 || quiet;
      return;
    }
    if (a.carrying) {
      const spot = nearest(state.spots, a.pos);
      if (dist(spot, a.pos) < CONFIG.igniteRange * 0.6) {
        const clear = !foes.some((f) => dist(f.pos, a.pos) < 30);
        b.goal = clear ? "light" : "idle";
        a.hold = clear;
        if (!clear && !b.path.length) { b.run = false; this.wander(a, a.pos, 70); }
        return;
      }
      a.hold = false;
      if (b.goal !== "carry" || !b.path.length) { b.goal = "carry"; this.go(a, spot, foes.map((f) => f.pos)); }
      b.run = quiet && a.stamina > (b.run ? 0.35 : 0.8);
      return;
    }
    if (this.dealerNear(a)) {
      const kinds = (["large", "medium", "small"] as const).filter((k) => a.money >= rules.priceFor(a, k));
      this.buy(a.id, this.random() < 0.6 ? kinds[0] : this.pick(kinds));
      b.path = [];
      b.think = 1.5 + this.random() * 2;
      return;
    }
    if (b.goal !== "shop" || !b.path.length) { b.goal = "shop"; this.go(a, this.random() < 0.7 ? nearest(state.pickups, a.pos) : this.pick(state.pickups)); }
    b.run = quiet && a.stamina > (b.run ? 0.35 : 0.8);
  }

  private away(from: Vec, danger: Vec[], min: number, max: number): Vec {
    let best = from, score = -Infinity;
    for (let i = 0; i < 24; i++) {
      const p = this.vec(this.pick(this.nodes)), d = dist(p, from);
      const s = Math.min(...danger.map((q) => dist(p, q))) - (d < min ? (min - d) * 3 : 0) - (d > max ? d - max : 0);
      if (s > score) { score = s; best = p; }
    }
    return best;
  }

  private patrol(a: Actor, b: Brain) {
    const suspects = this.state.actors.filter((o) => this.suspects(a, o)).sort((p, q) => dist(p.pos, a.pos) - dist(q.pos, a.pos));
    if (suspects.length) {
      // It takes a moment to react.
      if (b.goal !== "chase" && (b.noticed += 0.32) < 0.9) return;
      Object.assign(b, { goal: "chase", target: suspects[0].id, seen: { ...suspects[0].pos }, until: 6, run: true });
      this.go(a, suspects[0].pos);
      return;
    }
    b.noticed = 0;
    if (b.goal === "chase") {
      const t = b.target ? this.actor(b.target) : null;
      if (t && guilty(t) && t.grace <= 0 && b.until > 0) { if (!b.path.length && b.seen) this.wander(a, b.seen, 50); return; }
      Object.assign(b, { goal: "patrol", target: null, seen: null, path: [], run: false });
    }
    if (b.goal === "alert") {
      if (b.until > 0) { b.run = a.stamina > 0.15; if (!b.path.length && b.seen) this.wander(a, b.seen, 80); return; }
      Object.assign(b, { goal: "patrol", path: [], seen: null });
    }
    b.run = false;
    if (!b.path.length) { b.goal = "patrol"; this.wander(a); }
  }
}

export const guilty = (a: Player) => Boolean(a.carrying || a.pending);
export const nearest = (list: Vec[], to: Vec) => list.reduce((a, b) => (dist(a, to) <= dist(b, to) ? a : b));

/** Final standings: players by winnings, and which side earned more together. */
export function standings(state: GameState) {
  const players = [...state.actors].sort((a, b) => b.earned - a.earned || a.warnings - b.warnings);
  const total = (role: Role) => players.filter((p) => p.role === role).reduce((s, p) => s + p.earned, 0);
  const patrol = total("patrol"), rascal = total("rascal");
  return { players, patrol, rascal, winner: patrol === rascal ? null : patrol > rascal ? ("patrol" as const) : ("rascal" as const) };
}
