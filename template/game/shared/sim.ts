import { CONFIG, type Firework } from "./config.ts";
import { insideRing, type Pt } from "./places.ts";
import { Network } from "./roads.ts";
import * as rules from "./rules.ts";
import type { Player, Role, Vec } from "./rules.ts";
import { Surface, type DeckSegment } from "./surface.ts";
import { Walls } from "./walls.ts";
import { Water } from "./water.ts";

/** Everything about the map that the rules and the bots need. */
export interface GameMap { nav: Network; /** Crossings where dealers, launch spots and players may be placed. */ open: Set<number>; walls: Walls; surface: Surface; water: Water;
  /** Whether somebody can walk in a straight line over open ground, so not through a fence, a hedge or water. */
  free: (from: Pt, to: Pt) => boolean;
  /** The crossing to walk to first from anywhere: the closest that is not behind a house, a fence or a canal. */
  entry: (x: number, y: number) => number }

interface Brain {
  goal: "idle" | "lure" | "shout" | "shop" | "carry" | "light" | "escape" | "flee" | "patrol" | "chase" | "alert";
  path: Pt[]; think: number; until: number; cool: number; target: string | null; seen: Vec | null; noticed: number; run: boolean;
  /** In a chase after a player: seconds since that player was last in view, and how long to stand and look around. */
  hidden?: number; look?: number;
  /** Seconds this chaser can still run; below zero they are panting. */
  breath?: number;
  /** The player this bot keeps close to, far from where the round began. */
  host?: string;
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
  /** Opponents this player is in a chase with, by id. */
  tracks: string[];
  /** Seconds without a chase, and how long that may take before a bot is sent; only counts for humans. */
  bored: number; patience: number;
}
export type GameEvent =
  | { type: "launched"; id: string; at: Vec; kind: Firework }
  | { type: "escaped"; id: string; amount: number }
  | { type: "caught"; by: string; id: string; confiscated: "firework" | "reward"; penalised: boolean }
  | { type: "wrong"; by: string; id: string }
  | { type: "report"; at: Vec }
  /** A patrol member found a rascal who is up to something; only for those two. */
  | { type: "spotted"; by: string; id: string }
  | { type: "over" };
export interface GameState {
  left: number; zone: Vec; actors: Actor[]; pickups: Vec[]; spots: Vec[];
  /** Seconds until each dealer moves on, and where fireworks went off lately. */
  stays: number[]; used: Vec[];
  alerts: { at: Vec; left: number; kind: "launch" | "report" }[]; over: boolean;
}

const BOT_NAMES = ["Sven", "Fleur", "Daan", "Noor", "Bram", "Lotte", "Jip", "Saar", "Teun", "Mila", "Stijn", "Roos", "Guus", "Evi", "Koen", "Fenna", "Joep", "Isa", "Ruben", "Vera", "Thijs", "Lieke", "Max", "Tess", "Bas", "Nina", "Luuk", "Sofie", "Pim", "Anouk"];
const dist = rules.distance;
const newBrain = (): Brain => ({ goal: "idle", path: [], think: 0, until: 0, cool: 0, target: null, seen: null, noticed: 0, run: false });

/** Build the map data from a world file; coordinates in metres. Roads run on past `area`, but nothing is placed outside it. */
export function gameMap(ways: { kind: string; line: Pt[] }[], walls: Iterable<number[]>, decks: DeckSegment[], area: Pt[][] = [], ground?: (x: number, y: number) => number, barriers: Iterable<number[]> = [], water: Pt[][][] = []): GameMap {
  const nav = new Network(), surface = new Surface(decks, ground), blocks = new Walls();
  for (const [ax, ay, bx, by] of walls) blocks.add(ax, ay, bx, by);
  for (const { kind, line } of ways) if (kind !== "bus") nav.add(line, false, 0);
  const within = (p: Pt) => !area.length || area.some((r) => insideRing(p, r)), inside = (n: number) => within(nav.nodes[n]);
  const closed = new Walls();
  for (const [ax, ay, bx, by] of barriers) closed.add(ax, ay, bx, by);
  const wet = new Water(water);
  surface.wet = (x, y) => wet.at(x, y);
  const free = (from: Pt, to: Pt) => within(to) && blocks.clear(from, to) && closed.clear(from, to) && wet.clear(from, to);
  const open = new Set([...nav.mainland()].filter(inside)), cells = new Map<string, number[]>();
  for (const n of open) { const [x, y] = nav.nodes[n], k = `${Math.floor(x / 30)},${Math.floor(y / 30)}`; if (!cells.has(k)) cells.set(k, []); cells.get(k)!.push(n); }
  const entry = (x: number, y: number) => {
    const i = Math.floor(x / 30), j = Math.floor(y / 30), close: [number, number][] = [];
    for (let a = i - 2; a <= i + 2; a++) for (let b = j - 2; b <= j + 2; b++) for (const n of cells.get(`${a},${b}`) ?? []) close.push([Math.hypot(nav.nodes[n][0] - x, nav.nodes[n][1] - y), n]);
    close.sort((p, q) => p[0] - q[0]);
    return (close.slice(0, 24).find(([d, n]) => d < 1 || (blocks.clear([x, y], nav.nodes[n]) && closed.clear([x, y], nav.nodes[n]) && wet.clear([x, y], nav.nodes[n]))) ?? close[0])?.[1] ?? nav.nearest(x, y, open);
  };
  return { nav, entry, open, walls: blocks, surface, free, water: wet };
}

/** One round: rules, places, timers and bots. Has no idea of screens or networks, so a server can run it too. */
export class Sim {
  state: GameState;
  private events: GameEvent[] = [];
  private nodes: number[] = [];

  constructor(private map: GameMap, setup: { centre: Vec; humans: { id: string; name: string; role: Role; wish?: boolean }[] } | { restore: GameState }, private random: () => number = Math.random) {
    if ("restore" in setup) {
      this.state = setup.restore;
      // Rounds saved by an earlier version do not have these yet.
      for (const a of this.state.actors) { a.tracks ??= []; a.bored ??= 0; a.patience ??= CONFIG.boredom[a.role].first; }
      this.state.used ??= [];
      this.state.stays ??= this.state.pickups.map(() => this.stay());
      this.nodes = this.within(this.state.zone, CONFIG.zoneRadius);
      if (this.state.pickups.length <= CONFIG.pickups) this.outposts();
      return;
    }
    const zone = this.settle(setup.centre);
    this.state = { left: CONFIG.roundSeconds, zone, actors: [], pickups: [], spots: [], stays: [], used: [], alerts: [], over: false };
    this.nodes = this.within(zone, CONFIG.zoneRadius);
    for (let i = 0; i < CONFIG.pickups; i++) this.state.pickups.push(this.hideout(this.state.pickups, 110, 0));
    this.outposts();
    for (let i = 0; i < CONFIG.launchSpots; i++) this.state.spots.push(this.newSpot());
    for (const h of setup.humans) {
      const a = this.join(h.id, h.name, h.role, false);
      if (!h.wish) continue;
      // At the chosen place, or as close to it as can be: not next to a place of interest, and not far from the action.
      const fine = (p: Vec) => ![...this.state.pickups, ...this.state.spots].some((q) => dist(p, q) < 60), all = this.nodes.map((n) => this.vec(n)).filter(fine);
      const way = this.nodes.length ? nearest(this.nodes.map((n) => this.vec(n)), setup.centre) : null, linked = way && dist(way, setup.centre) < 40 && this.map.free([way.x, way.y], [setup.centre.x, setup.centre.y]);
      if (linked && dist(setup.centre, zone) < CONFIG.zoneRadius && fine(setup.centre)) a.pos = { ...setup.centre }; else if (all.length) a.pos = nearest(all, setup.centre);
    }
    const count = (role: Role) => setup.humans.filter((h) => h.role === role).length;
    const bots = rules.botsNeeded({ patrol: count("patrol"), rascal: count("rascal") }, Math.PI * CONFIG.zoneRadius ** 2);
    const names = BOT_NAMES.filter((n) => !setup.humans.some((h) => h.name.toLowerCase() === n.toLowerCase())).sort(() => this.random() - 0.5);
    for (const role of ["patrol", "rascal"] as const) for (let i = 0; i < bots[role]; i++) this.join(`bot-${role}-${i}`, names.pop() ?? `Player ${i + 1}`, role, true);
  }

  /** Dealers all over the rest of the map, for players who go exploring. */
  private outposts() {
    const { pickups, zone } = this.state, all = [...this.map.open].filter((n) => this.map.nav.neighbours(n) >= 2 && !this.map.surface.raised(...this.map.nav.nodes[n]));
    for (let i = 0; i < 1500 && pickups.length < CONFIG.outposts.most; i++) {
      const p = this.vec(this.pick(all));
      if (dist(p, zone) > CONFIG.zoneRadius && pickups.every((q) => dist(p, q) > CONFIG.outposts.apart) && this.map.walls.distance(p.x, p.y, 5) > 4) pickups.push(p);
    }
    this.state.stays = pickups.map(() => this.stay());
  }
  private far(p: Vec) { return dist(p, this.state.zone) > CONFIG.zoneRadius + 30; }
  /** Crossings to choose from around a place: those of the round, or of its own surroundings for whoever went far away. */
  private about(p: Vec, reach: number = CONFIG.zoneRadius): number[] {
    if (!this.far(p)) return this.nodes;
    const found = this.within(p, reach);
    return found.length > 8 ? found : this.nodes;
  }

  private within(c: Vec, r: number) {
    const out: number[] = [];
    this.map.nav.nodes.forEach(([x, y], i) => { if (this.map.open.has(i) && Math.hypot(x - c.x, y - c.y) < r && !this.map.surface.raised(x, y)) out.push(i); });
    return out;
  }
  private vec(node: number): Vec { const [x, y] = this.map.nav.nodes[node]; return { x, y }; }
  private pick<T>(list: T[]): T { return list[Math.floor(this.random() * list.length)]; }

  /** Move the centre inwards when the wanted place has too few streets around it, such as at the edge of the map. */
  private settle(c: Vec): Vec {
    let zone = { ...c };
    for (let i = 0; i < 6; i++) {
      const nodes = this.within(zone, CONFIG.zoneRadius);
      if (nodes.length > 45) break;
      const all = this.within(zone, CONFIG.zoneRadius * (1.5 + i)).map((n) => this.vec(n));
      if (!all.length) continue;
      zone = { x: (zone.x + all.reduce((s, p) => s + p.x, 0) / all.length) / 2, y: (zone.y + all.reduce((s, p) => s + p.y, 0) / all.length) / 2 };
    }
    return zone;
  }

  /** For trade that shuns the light: a public spot, or some way off the path where there is open ground, such as in a park. */
  private hideout(others: Vec[], apart: number, quiet: number, ok?: (p: Vec) => boolean, nodes = this.nodes): Vec {
    const spot = this.place(others, apart, quiet, ok, nodes);
    for (let i = 0; i < 12; i++) {
      const a = this.random() * 6.28, r = 6 + this.random() * 16, p = { x: spot.x + Math.cos(a) * r, y: spot.y + Math.sin(a) * r };
      if (this.map.walls.distance(p.x, p.y, 12) >= 11 && this.map.free([spot.x, spot.y], [p.x, p.y]) && !this.map.surface.raised(p.x, p.y)) return p;
    }
    return spot;
  }

  /** A public spot with at least two ways out, away from the given places; `quiet` prefers distance from houses. */
  private place(others: Vec[], apart: number, quiet: number, ok: (p: Vec) => boolean = () => true, nodes = this.nodes): Vec {
    const good = nodes.filter((n) => this.map.nav.neighbours(n) >= 2);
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
  /** Somewhere new: not where fireworks went off lately, and within reach of `from` or else of a dealer. */
  private newSpot(from?: Vec): Vec {
    const { pickups, spots, used } = this.state, { spotAway } = CONFIG;
    return this.hideout(spots, 90, 1, (p) => {
      const d = from ? dist(p, from) : Math.min(...pickups.map((q) => dist(p, q)));
      return d > spotAway.from && d < spotAway.to * (from ? 1 : 1.4) && pickups.every((q) => dist(p, q) > 70) && used.every((q) => dist(p, q) > 100);
    }, from && this.about(from, spotAway.to + 20));
  }
  private stay() { const { least, most } = CONFIG.dealerStays; return least + this.random() * (most - least); }
  /** Dealers move on after a while, but not from under a player's nose. */
  private dealers(dt: number) {
    const { pickups, stays, actors } = this.state;
    pickups.forEach((p, i) => {
      if ((stays[i] -= dt) > 0 || actors.some((a) => !a.bot && a.role === "rascal" && dist(a.pos, p) < 40)) return;
      stays[i] = this.stay();
      pickups[i] = this.hideout([...pickups.filter((q) => q !== p), ...this.state.spots], 110, 0, undefined, this.about(p, 160));
    });
  }

  join(id: string, name: string, role: Role, bot: boolean): Actor {
    // Teams start apart, and nobody starts next to a dealer or a launch spot.
    const foes = this.state.actors.filter((a) => a.role !== role).map((a) => a.pos);
    const people = bot ? this.state.actors.filter((a) => !a.bot) : [], host = people.length ? this.pick(people) : null;
    const company = host && this.random() < (host.role === role ? CONFIG.nearby.pals : CONFIG.nearby.foes) ? host.pos : null;
    const pos = this.place([...foes, ...this.state.pickups, ...this.state.spots], 60, 0, company ? this.around(company) : undefined);
    const a: Actor = { ...rules.newPlayer(id, role, pos), name, bot, z: 0, yaw: this.random() * 6.28, stamina: 1, tired: false, earned: 0, catches: 0, launches: 0, hold: false, grace: 0, brain: bot ? newBrain() : null, tracks: [], bored: 0, patience: CONFIG.boredom[role].first };
    this.state.actors.push(a);
    return a;
  }

  private around(c: Vec) { return (p: Vec) => { const d = dist(p, c); return d > CONFIG.nearby.from && d < CONFIG.nearby.to; }; }
  /** Bring some idle bots close to somebody who just came in, without anybody seeing them move. */
  private gather(a: Actor) {
    const { actors } = this.state, people = actors.filter((o) => !o.bot);
    const free = (o: Actor) => o.brain && !guilty(o) && !["chase", "shout", "alert", "lure"].includes(o.brain.goal) && !people.some((p) => dist(p.pos, o.pos) < 100 && (p !== a || this.inView(p, o)));
    const foes = actors.filter((o) => o.role !== a.role && free(o)).slice(0, 2), pals = actors.filter((o) => o.role === a.role && free(o)).slice(0, 1);
    for (const o of [...foes, ...pals]) {
      if (this.around(a.pos)(o.pos)) continue;
      const others = [...people.map((p) => p.pos), ...this.state.pickups, ...this.state.spots];
      const pos = this.place(others, CONFIG.nearby.from, 0, this.around(a.pos), this.about(a.pos, CONFIG.nearby.to));
      if (people.some((p) => dist(p.pos, pos) < 60 || (dist(p.pos, pos) < 100 && this.map.walls.clear([p.pos.x, p.pos.y], [pos.x, pos.y])))) continue;
      Object.assign(o, { pos, z: this.map.surface.height(pos.x, pos.y, 0) ?? 0 });
      Object.assign(o.brain!, { goal: "idle", path: [], think: 0, host: this.far(a.pos) ? a.id : undefined });
    }
  }

  /** Wherever a player goes there is something to do: a few bots of both teams, and places to light fireworks. */
  private company() {
    const { actors, spots } = this.state, people = actors.filter((a) => !a.bot);
    // Launch spots far away serve one player; without anybody near they go again.
    this.state.spots = spots.filter((p) => !this.far(p) || people.some((a) => dist(a.pos, p) < 450));
    for (const o of actors) if (o.brain?.host && (!this.actor(o.brain.host) || !this.far(this.actor(o.brain.host).pos))) { o.brain.host = undefined; o.brain.path = []; }
    for (const a of people) {
      if (!this.far(a.pos)) continue;
      const near = (role: Role) => actors.filter((o) => o.bot && o.role === role && dist(o.pos, a.pos) < CONFIG.nearby.to * 1.7).length;
      if (near(a.role === "patrol" ? "rascal" : "patrol") < 3 || near(a.role) < 1) this.gather(a);
      for (let i = 0; i < 2 && this.state.spots.filter((p) => dist(p, a.pos) < CONFIG.spotAway.to + 40).length < 2; i++) this.state.spots.push(this.newSpot(a.pos));
    }
  }
  private sinceCompany = 0;

  /** Those a player is in a chase with, wherever they are now. */
  /** What gives somebody away at first sight. */
  uniform(a: Actor) { return a.role === "patrol"; }
  rucksack(a: Actor) { return Boolean(a.carrying); }
  mates(a: Actor) { return this.state.actors.filter((o) => o !== a && !o.bot && o.role === a.role).map((o) => ({ name: o.name, ...o.pos })); }
  tracked(a: Actor): Actor[] { return a.tracks.map((id) => this.actor(id)).filter(Boolean); }

  /** Keep track of who is after whom. A chase starts when a rascal is found out and ends with distance, a catch or a clean pair of hands. */
  private follow() {
    const { actors } = this.state, rascals = actors.filter((a) => a.role === "rascal"), patrol = actors.filter((a) => a.role === "patrol");
    for (const p of patrol) for (const r of rascals) {
      if (p.bot && r.bot) continue;
      const on = p.tracks.includes(r.id);
      if (on ? guilty(r) && r.grace <= 0 && dist(p.pos, r.pos) <= CONFIG.chaseRange && !(p.bot && (p.brain?.hidden ?? 0) > CONFIG.mistakes.forget) : !guilty(r) || r.grace > 0 ? false : p.bot ? (p.brain?.goal === "chase" || p.brain?.goal === "shout") && p.brain.target === r.id && dist(p.pos, r.pos) <= CONFIG.recognise.running : p.penalty <= 0 && this.suspects(p, r)) {
        if (on) continue;
        p.tracks.push(r.id);
        r.tracks.push(p.id);
        this.events.push({ type: "spotted", by: p.id, id: r.id });
      } else if (on) this.lose(p, r);
    }
    // Whoever left the round is not chased any more.
    for (const a of actors) if (a.tracks.some((id) => !this.actor(id))) a.tracks = a.tracks.filter((id) => this.actor(id));
  }
  private lose(a: Actor, b: Actor) {
    a.tracks = a.tracks.filter((id) => id !== b.id);
    b.tracks = b.tracks.filter((id) => id !== a.id);
  }

  /** See to it that everybody gets their chase: send a bot to players who have not had one for a while. */
  private entertain(a: Actor, dt: number) {
    if (a.tracks.length) { a.bored = 0; a.patience = CONFIG.boredom[a.role].later; return; }
    if ((a.bored += dt) < a.patience || a.penalty > 0) return;
    // A rascal with empty hands has nothing to be chased for yet.
    if (a.role === "rascal" && (!guilty(a) || a.grace > 0)) return;
    const { actors } = this.state;
    if (actors.some((o) => o.brain?.goal === "lure" && o.brain.target === a.id)) return;
    const free = actors.filter((o) => o.brain && o.role !== a.role && o.penalty <= 0 && o.grace <= 0 && !o.pending && o.igniting === null && !o.tracks.length && !["chase", "shout", "lure"].includes(o.brain.goal));
    if (!free.length) return;
    const o = free.sort((p, q) => dist(p.pos, a.pos) - dist(q.pos, a.pos))[0];
    // Nobody can tell where a rascal got the fireworks, and an innocent one would only cost the player a fine.
    if (o.role === "rascal" && !o.carrying && dist(o.pos, a.pos) > 30) o.carrying = "small";
    Object.assign(o.brain!, { goal: "lure", target: a.id, until: 60, path: [], run: true });
    a.bored = a.patience - 12; // try another one soon if this does not work out
  }
  /** On the way to a player. True while busy with that. */
  private lured(a: Actor, b: Brain): boolean {
    if (b.goal !== "lure") return false;
    const to = b.target ? this.actor(b.target) : null;
    if (!to || b.until <= 0 || a.tracks.length || (a.role === "rascal" && !a.carrying) || (a.role === "patrol" && !guilty(to))) { Object.assign(b, { goal: "idle", target: null, path: [] }); return false; }
    b.run = a.stamina > 0.1 && dist(a.pos, to.pos) > 6;
    // Straight on where the player can be seen, or where the paths end short of them.
    const near = dist(a.pos, to.pos), node = this.map.nav.nodes[this.map.entry(to.pos.x, to.pos.y)], ended = Math.hypot(node[0] - a.pos.x, node[1] - a.pos.y) < 2 || (b.path.length === 1 && b.path[0][0] === b.seen?.x);
    if (ended) b.seen = { ...to.pos };
    if ((near < 25 && this.inView(a, to) && this.map.water.clear([a.pos.x, a.pos.y], [to.pos.x, to.pos.y])) || ended) b.path = [[to.pos.x, to.pos.y]];
    else {
      const end = b.path.at(-1);
      if (!end || Math.hypot(end[0] - to.pos.x, end[1] - to.pos.y) > 15) {
        this.go(a, to.pos);
        // Do not turn back to a crossing that was already passed.
        const [p, q] = b.path;
        if (q && Math.hypot(q[0] - a.pos.x, q[1] - a.pos.y) < Math.hypot(q[0] - p[0], q[1] - p[1])) b.path.shift();
      }
    }
    return true;
  }

  nameOf(id: string) { return this.actor(id)?.name ?? "Somebody"; }
  board() { return standings(this.state); }
  actor(id: string) { return this.state.actors.find((a) => a.id === id)!; }

  /** Whether one actor currently recognises another, which decides about name tags. */
  sees(viewer: Actor, target: Actor): boolean {
    // In a chase a player keeps recognising the other for as long as they are in view.
    if (!viewer.bot && viewer.tracks.includes(target.id) && this.inView(viewer, target)) return true;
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
  buy(id: string, kind: Firework) { const a = this.actor(id); 
    if (!this.dealerNear(a) || !rules.buyFirework(a, kind)) return false;
    // Somewhere else every time, or it would be running up and down between two places. Others who are on their way keep theirs.
    if (!a.bot) {
      const { spots } = this.state, here = (p: Vec) => (this.far(a.pos) ? dist(p, a.pos) < CONFIG.spotAway.to + 60 : !this.far(p));
      const busy = this.state.actors.some((o) => o !== a && !o.bot && o.carrying && spots.length && here(nearest(spots, o.pos)));
      if (!busy) {
        this.state.used = [...this.state.used, ...spots.filter(here)].slice(-8);
        this.state.spots = spots.filter((p) => !here(p));
        for (let i = 0; i < CONFIG.launchSpots; i++) this.state.spots.push(this.newSpot(a.pos));
      }
    }
    return true;
  }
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
    const near = this.state.actors.filter((a) => a.role === "rascal" && a.penalty <= 0 && a.grace <= 0 && dist(a.pos, by.pos) <= (by.bot ? CONFIG.catchRange : CONFIG.catchReach) && Math.abs(a.z - by.z) < 1.5);
    return near.sort((a, b) => Number(guilty(b)) - Number(guilty(a)) || dist(a.pos, by.pos) - dist(b.pos, by.pos))[0] ?? null;
  }
  catch(id: string): void {
    const by = this.actor(id), target = this.catchable(by);
    if (!target) return;
    const r = rules.attemptCatch(by, target, by.bot ? CONFIG.catchRange : CONFIG.catchReach);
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
    this.dealers(dt);
    for (const a of s.actors) {
      a.grace = Math.max(0, a.grace - dt);
      if (a.brain) this.think(a, a.brain, dt);
      const running = a.speed > CONFIG.disguiseMaxSpeed && !a.onBike;
      a.stamina = Math.max(0, Math.min(1, a.stamina + (running ? -dt / CONFIG.stamina[a.role] * (a.tired ? 0 : 1) : dt / CONFIG.restSeconds)));
      if (a.stamina <= 0) a.tired = true; else if (a.stamina > 0.3) a.tired = false;
      if (a.role === "rascal") this.light(a, dt);
      if (!a.bot) this.entertain(a, dt);
    }
    if ((this.sinceCompany += dt) > 3) { this.sinceCompany = 0; this.company(); }
    this.follow();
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
      this.state.used = [...this.state.used, { ...a.pos }].slice(-8);
      if (used >= 0) { spots.splice(used, 1); spots.push(this.newSpot(this.far(a.pos) ? a.pos : undefined)); }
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
    this.gather(a);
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
    Object.assign(a, { id: `bot-${a.role}-${Math.floor(this.random() * 1e9)}`, name: names.length ? this.pick(names) : "Player", bot: true, hold: false, brain: newBrain(), tracks: [] });
  }

  /** Whether the way between two actors is free, whoever they are. */
  inView(a: Actor, b: Actor) { return this.map.walls.clear([a.pos.x, a.pos.y], [b.pos.x, b.pos.y]); }

  private alert(at: Vec, kind: "launch" | "report") {
    this.state.alerts.push({ at, left: 60, kind });
    // The closest free bots go and look.
    this.state.actors.filter((a) => a.brain && a.role === "patrol" && a.brain.goal !== "chase" && a.brain.goal !== "shout").sort((a, b) => dist(a.pos, at) - dist(b.pos, at))
      .slice(0, kind === "launch" ? 3 : 2).forEach((a) => { if (dist(a.pos, at) < 340) { Object.assign(a.brain!, { goal: "alert", until: 35, seen: { ...at }, run: true }); this.go(a, at); } });
  }

  // Bots. They only use what a player in their place could see.

  private go(a: Actor, to: Vec, avoid: Vec[] = []) {
    const { nav, entry } = this.map;
    a.brain!.path = nav.route(entry(a.pos.x, a.pos.y), entry(to.x, to.y), avoid.length ? ([x, y]) => avoid.reduce((s, v) => s + Math.max(0, 45 - Math.hypot(v.x - x, v.y - y)) * 4, 0) : undefined) ?? [];
    // The last bit over the grass.
    const { path } = a.brain!, end = path.at(-1) ?? [a.pos.x, a.pos.y] as Pt;
    if (Math.hypot(end[0] - to.x, end[1] - to.y) > 1 && Math.hypot(end[0] - to.x, end[1] - to.y) < 25 && this.map.free(end, [to.x, to.y])) path.push([to.x, to.y]);
  }
  private wander(a: Actor, centre?: Vec, radius: number = CONFIG.zoneRadius) {
    const host = a.brain?.host ? this.actor(a.brain.host) : null;
    if (!centre) { centre = host ? host.pos : this.state.zone; if (host) radius = CONFIG.nearby.to; }
    const nodes = this.about(centre, radius), middle = centre, near = nodes.filter((n) => dist(this.vec(n), middle) < radius);
    this.go(a, this.vec(this.pick(near.length ? near : nodes)));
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
    const { pace: { least, most }, breath, puff } = CONFIG.mistakes, fresh = () => breath.least + this.random() * (breath.most - breath.least);
    if (target && !target.bot) {
      if (this.puzzled(a, b, target, dt)) return;
      b.breath = (b.breath ?? fresh()) - dt;
      if (b.breath < -puff) b.breath = fresh();
    } else { b.hidden = b.look = 0; b.breath = undefined; }
    const own = least + (most - least) * ((a.name.length * 7 + a.name.charCodeAt(0)) % 10) / 9;
    const speed = b.run ? Math.min(this.topSpeed(a), CONFIG.runSpeed * (a.role !== "patrol" ? 0.95 : target && !target.bot ? ((b.breath ?? 0) < 0 ? CONFIG.tiredSpeed / CONFIG.runSpeed : own) : 0.97)) : CONFIG.walkSpeed * (0.9 + (a.name.length % 5) * 0.06);
    if (target && b.seen && dist(a.pos, target.pos) < 25 && this.map.walls.clear([a.pos.x, a.pos.y], [target.pos.x, target.pos.y]) && this.map.water.clear([a.pos.x, a.pos.y], [target.pos.x, target.pos.y])) {
      this.step(a, target.pos, speed, dt);
      if (b.cool <= 0 && dist(a.pos, target.pos) <= CONFIG.catchRange && Math.abs(a.z - target.z) < 1.5) { b.cool = 1.2; this.catch(a.id); }
      return;
    }
    while (b.path.length && Math.hypot(b.path[0][0] - a.pos.x, b.path[0][1] - a.pos.y) < 0.6) b.path.shift();
    if (b.path.length) this.step(a, { x: b.path[0][0], y: b.path[0][1] }, speed, dt); else a.speed = 0;
  }

  /** What a chaser does who has lost sight of a player: look around, and perhaps run the wrong way. True while standing still. */
  private puzzled(a: Actor, b: Brain, target: Actor, dt: number): boolean {
    const { look, wrongWay, forget } = CONFIG.mistakes;
    if (dist(a.pos, target.pos) < CONFIG.recognise.running && this.inView(a, target)) {
      b.hidden = b.look = 0;
      // Nobody gives up on somebody who is running right in front of them.
      if (guilty(target) && target.grace <= 0) { b.until = Math.max(b.until, 1); b.seen = { ...target.pos }; if (!b.path.length) this.go(a, target.pos); }
      return false;
    }
    if (!b.hidden) {
      b.look = look.least + this.random() * (look.most - look.least);
      if (this.random() < wrongWay) { const at = b.seen ?? a.pos; b.path = []; this.wander(a, at, 45); }
    }
    b.hidden = (b.hidden ?? 0) + dt;
    if (b.hidden > forget) { Object.assign(b, { goal: "patrol", target: null, seen: null, path: [], run: false }); return false; }
    if ((b.look ?? 0) <= 0) return false;
    b.look! -= dt;
    a.speed = 0;
    return true;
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
    if (this.lured(a, b)) return;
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
      // Leave alone the spot a human is on the way to.
      const claimed = state.actors.filter((o) => o !== a && !o.bot && o.carrying).map((o) => nearest(state.spots, o.pos)), open = state.spots.filter((p) => !claimed.includes(p));
      const spot = nearest(open.length ? open : state.spots, a.pos);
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
    if (b.goal !== "shop" || !b.path.length) { b.goal = "shop"; this.go(a, this.random() < 0.7 ? nearest(state.pickups, a.pos) : this.pick(this.dealersFor(a))); }
    b.run = quiet && a.stamina > (b.run ? 0.35 : 0.8);
  }

  /** Dealers a bot would think of: those of the round, or the ones around the player it keeps company. */
  private dealersFor(a: Actor): Vec[] {
    const { pickups } = this.state, close = a.brain?.host ? pickups.filter((p) => dist(p, a.pos) < 420) : pickups.slice(0, CONFIG.pickups);
    return close.length ? close : [nearest(pickups, a.pos)];
  }

  private away(from: Vec, danger: Vec[], min: number, max: number): Vec {
    let best = from, score = -Infinity;
    const nodes = this.about(from, max);
    for (let i = 0; i < 24; i++) {
      const p = this.vec(this.pick(nodes)), d = dist(p, from);
      const s = Math.min(...danger.map((q) => dist(p, q))) - (d < min ? (min - d) * 3 : 0) - (d > max ? d - max : 0);
      if (s > score) { score = s; best = p; }
    }
    return best;
  }

  /** A bot has found a human out: it stops and calls, and only then gives chase. */
  private shout(a: Actor, b: Brain, to: Actor | null) {
    if (!to || !guilty(to) || to.grace > 0) { Object.assign(b, { goal: "patrol", target: null, path: [], seen: null }); return; }
    if (b.goal !== "shout") { Object.assign(b, { goal: "shout", target: to.id, path: [], until: CONFIG.headStart, run: false }); return; }
    if (b.until > 0) return;
    Object.assign(b, { goal: "chase", target: to.id, seen: { ...to.pos }, until: 6, run: true, path: [] });
    this.go(a, to.pos);
  }

  private patrol(a: Actor, b: Brain) {
    const suspects = this.state.actors.filter((o) => this.suspects(a, o)).sort((p, q) => dist(p.pos, a.pos) - dist(q.pos, a.pos));
    if (suspects.length) {
      // A player gets their head start as well when this bot was after somebody else.
      if (b.goal === "chase" && !suspects[0].bot && b.target !== suspects[0].id) {
        const now = b.target ? this.actor(b.target) : null;
        if (now && suspects.includes(now)) suspects.unshift(now); else { this.shout(a, b, suspects[0]); return; }
      }
      // It takes a moment to react.
      if (b.goal !== "chase") {
        const first = suspects[0];
        b.target = first.id;
        if (!first.bot) { this.shout(a, b, first); return; }
        if ((b.noticed += 0.32) < 0.9) return;
      }
      Object.assign(b, { goal: "chase", target: suspects[0].id, seen: { ...suspects[0].pos }, until: 6, run: true });
      this.go(a, suspects[0].pos);
      return;
    }
    b.noticed = 0;
    if (b.goal === "shout") { this.shout(a, b, b.target ? this.actor(b.target) : null); return; }
    if (b.goal === "lure") {
      const to = b.target ? this.actor(b.target) : null;
      if (to && guilty(to) && to.grace <= 0 && dist(a.pos, to.pos) < CONFIG.shoutRange && this.inView(a, to)) { this.shout(a, b, to); return; }
    }
    if (this.lured(a, b)) return;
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
