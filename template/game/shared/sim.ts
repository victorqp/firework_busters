import { Cover, inFront } from "./cover.ts";
import { CONFIG, type Firework } from "./config.ts";
import { insideRing, type Pt } from "./places.ts";
import { Network } from "./roads.ts";
import * as rules from "./rules.ts";
import type { Player, Role, Vec } from "./rules.ts";
import { Surface, type DeckSegment } from "./surface.ts";
import { Walls } from "./walls.ts";
import { Water } from "./water.ts";

/** Everything about the map that the rules and the bots need. */
export interface GameMap { nav: Network; /** Crossings where dealers, launch spots and players may be placed. */ open: Set<number>; walls: Walls; surface: Surface; water: Water; /** Trees and hedges to hide behind. */ cover: Cover;
  /** Whether somebody can walk in a straight line over open ground, so not through a fence, a hedge or water. */
  free: (from: Pt, to: Pt) => boolean;
  /** The crossing to walk to first from anywhere: the closest that is not behind a house, a fence or a canal. */
  entry: (x: number, y: number) => number }

interface Brain {
  goal: "idle" | "shout" | "shop" | "carry" | "light" | "escape" | "flee" | "patrol" | "chase" | "alert" | "hide";
  path: Pt[]; think: number; until: number; cool: number; target: string | null; seen: Vec | null; noticed: number; run: boolean;
  /** In a chase after a player: seconds since that player was last in view, and how long to stand and look around. */
  hidden?: number; look?: number;
  /** Seconds the patrol still stands and looks at the end of a street, and how long a rascal has been behind a tree. */
  rest?: number; hiding?: number;
  /** Seconds until the hand is on the button. */
  press?: number;
  /** Seconds this chaser can still run; below zero they are panting. */
  breath?: number;
  /** The part of the map where this bot stays for now, far from where the round began. */
  home?: Vec;
}
export interface Actor extends Player {
  name: string; bot: boolean; z: number; yaw: number;
  /** Where this rascal can light the fireworks they carry; only they know. */
  spots: Vec[];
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

}
export type GameEvent =
  | { type: "launched"; id: string; at: Vec; kind: Firework }
  | { type: "escaped"; id: string; amount: number }
  | { type: "caught"; by: string; id: string; confiscated: "firework" | "reward"; penalised: boolean }
  | { type: "report"; at: Vec }
  /** A patrol member found a rascal who is up to something; only for those two. */
  | { type: "spotted"; by: string; id: string }
  | { type: "over" };
export interface GameState {
  left: number; zone: Vec; actors: Actor[]; pickups: Vec[];
  /** Seconds until each dealer moves on, and where fireworks went off lately. */
  stays: number[]; used: Vec[];
  alerts: { at: Vec; left: number; kind: "launch" | "report" }[]; over: boolean;
}

const other = (role: Role): Role => (role === "patrol" ? "rascal" : "patrol");
const BOT_NAMES = ["Sven", "Fleur", "Daan", "Noor", "Bram", "Lotte", "Jip", "Saar", "Teun", "Mila", "Stijn", "Roos", "Guus", "Evi", "Koen", "Fenna", "Joep", "Isa", "Ruben", "Vera", "Thijs", "Lieke", "Max", "Tess", "Bas", "Nina", "Luuk", "Sofie", "Pim", "Anouk"];
const dist = rules.distance;
const newBrain = (): Brain => ({ goal: "idle", path: [], think: 0, until: 0, cool: 0, target: null, seen: null, noticed: 0, run: false });

/** Build the map data from a world file; coordinates in metres. Roads run on past `area`, but nothing is placed outside it. */
export function gameMap(ways: { kind: string; line: Pt[] }[], walls: Iterable<number[]>, decks: DeckSegment[], area: Pt[][] = [], ground?: (x: number, y: number) => number, barriers: Iterable<number[]> = [], water: Pt[][][] = [], cover = new Cover()): GameMap {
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
  return { nav, entry, open, walls: blocks, surface, free, water: wet, cover };
}

const SQUARE = 100, grounds = new WeakMap<GameMap, Map<string, number[]>>();
/** The places of a map where somebody may stand, by squares of a hundred metres: a round asks for those nearby all the time. */
function ground(map: GameMap) {
  let cells = grounds.get(map);
  if (!cells) {
    grounds.set(map, (cells = new Map()));
    for (const [n, [x, y]] of map.nav.nodes.entries()) if (map.open.has(n) && !map.surface.raised(x, y)) {
      const k = `${Math.floor(x / SQUARE)},${Math.floor(y / SQUARE)}`, cell = cells.get(k);
      if (cell) cell.push(n); else cells.set(k, [n]);
    }
  }
  return cells;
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
      for (const a of this.state.actors) { a.tracks ??= []; a.spots ??= []; }
      this.state.used ??= [];
      this.state.stays ??= this.state.pickups.map(() => this.stay());
      this.nodes = this.within(this.state.zone, CONFIG.zoneRadius);
      if (this.state.pickups.length <= CONFIG.pickups) this.outposts();
      return;
    }
    const zone = this.settle(setup.centre);
    this.state = { left: CONFIG.roundSeconds, zone, actors: [], pickups: [], stays: [], used: [], alerts: [], over: false };
    this.nodes = this.within(zone, CONFIG.zoneRadius);
    for (let i = 0; i < CONFIG.pickups; i++) this.state.pickups.push(this.hideout(this.state.pickups, 110, 0));
    this.outposts();
    for (const h of setup.humans) {
      const a = this.join(h.id, h.name, h.role, false);
      if (!h.wish) continue;
      // At the chosen place, or as close to it as can be: not next to a place of interest, and not far from the action.
      const fine = (p: Vec) => !this.state.pickups.some((q) => dist(p, q) < 60), all = this.nodes.map((n) => this.vec(n)).filter(fine);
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

  /** Crossings and bends within r metres where somebody may stand, in the order of the map. */
  private within(c: Vec, r: number) {
    const cells = ground(this.map), out: number[] = [], nodes = this.map.nav.nodes;
    for (let i = Math.floor((c.x - r) / SQUARE); i <= Math.floor((c.x + r) / SQUARE); i++) for (let j = Math.floor((c.y - r) / SQUARE); j <= Math.floor((c.y + r) / SQUARE); j++)
      for (const n of cells.get(`${i},${j}`) ?? []) if (Math.hypot(nodes[n][0] - c.x, nodes[n][1] - c.y) < r) out.push(n);
    return out.sort((p, q) => p - q);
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
  private newSpot(from: Vec, spots: Vec[], last: Vec[] = []): Vec {
    const { pickups, used } = this.state, { spotAway } = CONFIG;
    return this.hideout(spots, 60, 1, (p) => {
      const d = from ? dist(p, from) : Math.min(...pickups.map((q) => dist(p, q)));
      return d > spotAway.from && d < spotAway.to * (from ? 1 : 1.4) && pickups.every((q) => dist(p, q) > 70) && used.every((q) => dist(p, q) > 60) && last.every((q) => dist(p, q) > 40);
    }, from && this.about(from, spotAway.to + 20));
  }
  private stay() { const { least, most } = CONFIG.dealerStays; return least + this.random() * (most - least); }
  /** Dealers move on after a while, but not from under a player's nose. */
  private dealers(dt: number) {
    const { pickups, stays, actors } = this.state;
    pickups.forEach((p, i) => {
      if ((stays[i] -= dt) > 0 || actors.some((a) => a.role === "rascal" && dist(a.pos, p) < 40)) return;
      stays[i] = this.stay();
      pickups[i] = this.hideout(pickups.filter((q) => q !== p), 110, 0, undefined, this.about(p, 160));
    });
  }

  join(id: string, name: string, role: Role, bot: boolean): Actor {
    // Teams start apart, and nobody starts next to a dealer or a launch spot.
    const foes = this.state.actors.filter((a) => a.role !== role).map((a) => a.pos);
    const pos = this.place([...foes, ...this.state.pickups], 60, 0);
    const a: Actor = { ...rules.newPlayer(id, role, pos), name, bot, spots: [], z: 0, yaw: this.random() * 6.28, stamina: 1, tired: false, earned: 0, catches: 0, launches: 0, hold: false, grace: 0, brain: bot ? newBrain() : null, tracks: [] };
    this.state.actors.push(a);
    return a;
  }

  /** Whether somebody would see a person appear there. */
  private noticed(pos: Vec) { return this.state.actors.some((p) => !p.bot && (dist(p.pos, pos) < 60 || (dist(p.pos, pos) < 100 && this.map.walls.clear([p.pos.x, p.pos.y], [pos.x, pos.y])))); }

  /** How many opponents there are around somebody for every one of their own team. In every part of the map it should be about one, whoever plays them. */
  private odds(a: Actor, without?: Actor): number {
    let own = 0, foes = 0;
    for (const o of this.state.actors) if (o !== without && o.penalty <= 0 && dist(o.pos, a.pos) < CONFIG.company.reach) { if (o.role === a.role) own++; else foes++; }
    return foes / Math.max(1, own);
  }
  /** Somebody of that team for the surroundings of a place, unseen: one who is not needed where they are, or else a new one. */
  private bring(role: Role, a: Actor, at: Vec = a.pos, join = true): boolean {
    const { actors } = this.state, people = actors.filter((o) => !o.bot), { reach, most } = CONFIG.company;
    // Whoever can be spared best: not busy, and those they leave behind are still better off than this one is now.
    const now = this.odds(a), left = new Map<Actor, number>();
    for (const o of actors) if (o.brain && o.role === role && !o.pending && o.igniting === null && !o.tracks.length && o.penalty <= 0 && !["chase", "shout", "alert", "flee"].includes(o.brain.goal) && dist(o.pos, a.pos) > reach)
      left.set(o, Math.min(9, ...actors.filter((p) => p.role !== role && p.penalty <= 0 && dist(p.pos, o.pos) < reach).map((p) => this.odds(p, o))));
    const spare = [...left.keys()].filter((o) => left.get(o)! > now + 0.01).sort((p, q) => left.get(q)! - left.get(p)! || dist(p.pos, at) - dist(q.pos, at));
    // Out of sight, but near enough to count as an opponent, and rather on the side where the other is heading.
    const nodes = this.within(at, CONFIG.nearby.to), near = (p: Vec) => dist(p, a.pos) > CONFIG.nearby.from && dist(p, a.pos) < reach * 0.85;
    if (!nodes.length) return false;
    const pos = this.place([...people.map((p) => p.pos), ...this.state.pickups], CONFIG.nearby.from, 0, near, nodes);
    if (!near(pos)) return false;
    const settle = (o: Actor, pos: Vec, home?: Vec) => { Object.assign(o, { pos, z: this.map.surface.height(pos.x, pos.y, 0) ?? 0 }); Object.assign(o.brain!, { goal: "idle", path: [], think: 0, home: home && this.far(home) ? { ...home } : undefined }); };
    const o = spare.find((x) => !this.noticed(x.pos));
    if (o && !this.noticed(pos)) { settle(o, pos, at); return true; }
    // Somebody is looking: then they walk there.
    if (spare.length && dist(spare[0].pos, at) < 300) { Object.assign(spare[0].brain!, { goal: role === "patrol" ? "patrol" : "shop", home: this.far(at) ? { ...at } : undefined }); this.go(spare[0], at); return true; }
    if (this.noticed(pos)) return false;
    if (!join || actors.filter((x) => x.id.startsWith("extra")).length >= most * 2) return false;
    // Always one for each team, or the larger one would have the advantage.
    const add = (r: Role) => { const free = BOT_NAMES.filter((n) => !actors.some((x) => x.name.toLowerCase() === n.toLowerCase())); return this.join(`extra-${r}-${actors.length}`, free.length ? this.pick(free) : `Player ${actors.length}`, r, true); };
    settle(add(role), pos, at);
    const second = add(other(role));
    if (this.noticed(second.pos)) second.pos = this.place(people.map((p) => p.pos), 120, 0);
    return true;
  }
  /** Somebody just came in: do not let them look for opponents. */
  private gather(a: Actor) { if (this.odds(a) < CONFIG.company.ratio) this.bring(other(a.role), a, a.pos, false); }

  /** Wherever players go there is something to do: opponents, and places to light fireworks. */
  private company(dt: number) {
    const { actors } = this.state;
    for (const o of actors) if (o.brain?.home && !actors.some((p) => p.role !== o.role && dist(p.pos, o.brain!.home!) < 400)) { o.brain.home = undefined; o.brain.path = []; }
    // Nobody is left without opponents, bot or person: a rascal would earn without any risk, and a patrol nothing at all.
    for (const a of [...actors]) {
      if (a.tracks.length || a.penalty > 0 || this.odds(a) >= CONFIG.company.ratio) { this.alone.delete(a.id); continue; }
      const t = (this.alone.get(a.id) ?? 0) + dt;
      this.alone.set(a.id, t);
      if (t < CONFIG.company.wait) continue;
      this.alone.set(a.id, 0);
      // Whoever keeps going meets them ahead: somebody left behind would never catch up.
      const was = this.before.get(a.id) ?? a.pos, k = Math.min(6, 130 / (dist(was, a.pos) || 1)), ahead = { x: a.pos.x + (a.pos.x - was.x) * k, y: a.pos.y + (a.pos.y - was.y) * k };
      if (!this.bring(other(a.role), a, this.within(ahead, 120).length > 5 ? ahead : a.pos)) this.alone.set(a.id, CONFIG.company.wait - 3);
    }
    for (const a of actors) this.before.set(a.id, { ...a.pos });
  }
  /** For how long somebody has been short of opponents. */
  private readonly alone = new Map<string, number>();
  /** The launch spots that came with the last purchase of everybody, also when they were caught with it. */
  private readonly lit = new Map<string, Vec[]>();
  /** Where everybody was a moment ago, to know which way they are going. */
  private readonly before = new Map<string, Vec>();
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
      const on = p.tracks.includes(r.id);
      // A bot that has lost sight of somebody gives up of its own accord; a person decides that for themselves.
      const goes = on ? dist(p.pos, r.pos) <= CONFIG.chaseRange && (p.brain?.hidden ?? 0) <= CONFIG.mistakes.forget : p.penalty <= 0 && this.suspects(p, r);
      if (guilty(r) && r.grace <= 0 && goes) {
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

  nameOf(id: string) { return this.actor(id)?.name ?? "Somebody"; }
  board() { return standings(this.state); }
  actor(id: string) { return this.state.actors.find((a) => a.id === id)!; }

  /** Whether one actor currently recognises another, which decides about name tags. */
  sees(viewer: Actor, target: Actor): boolean {
    // In a chase a player keeps recognising the other for as long as they are in view.
    if (viewer.tracks.includes(target.id) && this.inView(viewer, target)) return true;
    if (dist(viewer.pos, target.pos) > CONFIG.recognise.ally) return false;
    return (viewer.role === target.role || this.aware(viewer, target)) && rules.recognises(viewer, target, this.inView(viewer, target));
  }
  /** Whether somebody looks that way, or hears the other. The same for bots and people. */
  aware(viewer: Actor, target: Actor): boolean {
    const d = dist(viewer.pos, target.pos), { hear, touch } = CONFIG.eyes;
    return d < touch || inFront(viewer.pos, viewer.yaw, target.pos) || (d < hear && (target.speed > CONFIG.disguiseMaxSpeed || target.igniting !== null));
  }
  /** Whether the viewer can tell that a recognised rascal is up to something. */
  suspects(viewer: Actor, target: Actor): boolean {
    return target.role === "rascal" && target.grace <= 0 && this.sees(viewer, target)
      && (target.igniting !== null || Boolean(target.pending) || (Boolean(target.carrying) && dist(viewer.pos, target.pos) < CONFIG.carryVisible));
  }
  topSpeed(a: Actor) { return a.onBike ? CONFIG.bikeSpeed : a.penalty > 0 ? CONFIG.walkSpeed : a.tired ? CONFIG.tiredSpeed : CONFIG.runSpeed; }
  dealerNear(a: Actor) { return this.state.pickups.some((p) => dist(p, a.pos) < CONFIG.buyRange); }
  spotNear(a: Actor) { return a.spots.some((p) => dist(p, a.pos) < CONFIG.igniteRange); }

  /** Position of a human, as reported by the client. */
  move(id: string, x: number, y: number, z: number, speed: number, yaw: number) { Object.assign(this.actor(id), { pos: { x, y }, z, speed, yaw }); }
  buy(id: string, kind: Firework) { const a = this.actor(id); 
    if (!this.dealerNear(a) || !rules.buyFirework(a, kind)) return false;
    // Whoever buys gets places of their own to light them, somewhere else every time. Nobody is in anybody's way.
    const last = this.lit.get(id) ?? [];
    a.spots = [];
    while (a.spots.length < CONFIG.launchSpots) a.spots.push(this.newSpot(a.pos, a.spots, last));
    this.lit.set(id, [...a.spots]);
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
    const near = this.state.actors.filter((a) => a.role === "rascal" && a.penalty <= 0 && a.grace <= 0 && dist(a.pos, by.pos) <= CONFIG.catchReach && Math.abs(a.z - by.z) < 1.5);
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
      target.spots = [];
      target.grace = CONFIG.graceSeconds;
      if (target.brain) Object.assign(target.brain, { goal: "idle", path: [], until: 0, think: 1.5 });
      if (r.penalised) target.onBike = false;
      this.events.push({ type: "caught", by: id, id: target.id, confiscated: r.confiscated, penalised: r.penalised });
    }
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
    }
    if ((this.sinceCompany += dt) > 3) { this.company(this.sinceCompany); this.sinceCompany = 0; }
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
      a.spots = [];
      this.state.used = [...this.state.used, { ...a.pos }].slice(-8);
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
    const near = [...this.state.pickups, ...actors.filter((o) => o.role !== role).map((o) => o.pos)];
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

  /** Whether nothing hides the second from the first, whoever they are: no house, no high hedge, and no tree they stand behind. */
  inView(a: Actor, b: Actor) { return this.map.walls.clear([a.pos.x, a.pos.y], [b.pos.x, b.pos.y]) && (dist(a.pos, b.pos) < CONFIG.eyes.touch || !this.map.cover.hides(a.pos, b.pos, b.speed <= CONFIG.disguiseMaxSpeed)); }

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
    const home = a.brain?.home;
    if (!centre) { centre = home ?? this.state.zone; if (home) radius = CONFIG.company.reach; }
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
    // At the end of a street the patrol stands still and looks to both sides before walking on.
    if (b.goal === "patrol" && !b.path.length && (b.rest ?? 0) > 0) { b.rest! -= dt; a.speed = 0; a.yaw += Math.sin(b.rest! * 2.4) * 2 * dt; return; }
    const target = b.goal === "chase" && b.target ? this.actor(b.target) : null;
    const { pace: { least, most }, breath, puff } = CONFIG.mistakes, fresh = () => breath.least + this.random() * (breath.most - breath.least);
    // The same for everybody they are after: bots make their mistakes with bots as well.
    if (target) {
      if (this.puzzled(a, b, target, dt)) return;
      b.breath = (b.breath ?? fresh()) - dt;
      if (b.breath < -puff) b.breath = fresh();
    } else { b.hidden = b.look = 0; b.breath = undefined; }
    const own = least + (most - least) * ((a.name.length * 7 + a.name.charCodeAt(0)) % 10) / 9;
    const speed = b.run ? Math.min(this.topSpeed(a), CONFIG.runSpeed * (a.role !== "patrol" ? 0.95 : target ? ((b.breath ?? 0) < 0 ? CONFIG.tiredSpeed / CONFIG.runSpeed : own) : 0.97)) : CONFIG.walkSpeed * (0.9 + (a.name.length % 5) * 0.06);
    if (target && b.seen && dist(a.pos, target.pos) < 25 && this.inView(a, target) && this.map.water.clear([a.pos.x, a.pos.y], [target.pos.x, target.pos.y])) {
      this.step(a, target.pos, speed, dt);
      // Like a person, a bot needs a moment to press the button, and the other may be out of reach again by then.
      if (dist(a.pos, target.pos) > CONFIG.catchReach || Math.abs(a.z - target.z) >= 1.5) b.press = undefined;
      else if ((b.press ??= CONFIG.mistakes.press.least + this.random() * (CONFIG.mistakes.press.most - CONFIG.mistakes.press.least)) > 0) b.press -= dt;
      else if (b.cool <= 0) { b.cool = 1.2; b.press = undefined; this.catch(a.id); }
      return;
    }
    while (b.path.length && Math.hypot(b.path[0][0] - a.pos.x, b.path[0][1] - a.pos.y) < (b.goal === "hide" ? 0.25 : 0.6)) b.path.shift();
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
    a.yaw += (a.name.length % 2 ? 2.6 : -2.6) * dt; // looking around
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
    const { state } = this, foes = state.actors.filter((o) => o.role === "patrol" && this.sees(a, o));
    // Whoever is after them shows on the map, for a bot as for a person.
    const after = this.tracked(a), threats = [...after, ...foes.filter((o) => !after.includes(o) && (dist(o.pos, a.pos) < 8 || (o.speed > CONFIG.disguiseMaxSpeed && dist(o.pos, a.pos) < 32)))];
    if (guilty(a) && threats.length && (b.goal !== "flee" || !b.path.length)) {
      Object.assign(b, { goal: "flee", until: 7, run: true });
      a.hold = false;
      this.go(a, this.away(a.pos, threats.map((t) => t.pos), 90, 190), threats.map((t) => t.pos));
      return;
    }
    if (b.goal === "flee" && (b.until > 0 || after.length) && b.path.length) return;
    const quiet = !foes.length;
    if (a.pending) {
      if (b.goal !== "escape" || !b.path.length) { b.goal = "escape"; this.go(a, this.away(a.pos, [a.pending.origin, ...foes.map((f) => f.pos)], CONFIG.escapeRadius + 15, 200)); }
      b.run = threats.length > 0 || dist(a.pos, a.pending.origin) < 45 || quiet;
      return;
    }
    if (a.carrying) {
      const spot = nearest(a.spots, a.pos);
      // Somebody of the patrol looks this way: behind a tree until they turn round or walk on, but not for ever.
      const eyes = foes.filter((f) => dist(f.pos, a.pos) < 32 && (dist(f.pos, a.pos) < 12 || inFront(f.pos, f.yaw, a.pos)));
      if (!eyes.length) b.hiding = 0;
      else if ((b.hiding ?? 0) < 16 && !a.tracks.length && this.hide(a, b, nearest2(eyes, a.pos))) { a.hold = false; b.hiding = (b.hiding ?? 0) + 0.32; return; }
      if (dist(spot, a.pos) < CONFIG.igniteRange * 0.6) {
        const clear = !eyes.length;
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
    if (b.goal !== "shop" || !b.path.length) { b.goal = "shop"; this.go(a, !b.home && this.random() < 0.7 ? nearest(state.pickups, a.pos) : this.pick(this.dealersFor(a))); }
    b.run = quiet && a.stamina > (b.run ? 0.35 : 0.8);
  }

  /** Walk to the far side of a tree close by and wait there. False when there is none. */
  private hide(a: Actor, b: Brain, from: Vec): boolean {
    const places = this.map.cover.trees(a.pos, 14).map((t) => { const d = dist(t, from) || 1; return { x: t.x + ((t.x - from.x) / d) * 0.95, y: t.y + ((t.y - from.y) / d) * 0.95 }; })
      .filter((p) => dist(p, from) > 6 && this.map.free([a.pos.x, a.pos.y], [p.x, p.y]) && !this.map.water.at(p.x, p.y));
    if (!places.length) return false;
    const to = nearest(places, a.pos);
    b.goal = "hide"; b.run = false;
    if (dist(to, a.pos) < 0.35) { b.path = []; a.yaw = Math.atan2(-(from.x - a.pos.x), from.y - a.pos.y); } else b.path = [[to.x, to.y]];
    return true;
  }

  /** Dealers a bot would think of: those of the round, or those in the part of the map where it is. */
  private dealersFor(a: Actor): Vec[] {
    const { pickups } = this.state, home = a.brain?.home, close = home ? pickups.filter((p) => dist(p, home) < 220) : pickups.slice(0, CONFIG.pickups);
    return close.length ? close : [nearest(pickups, home ?? a.pos)];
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
      if (b.goal === "chase" && b.target !== suspects[0].id) {
        const now = b.target ? this.actor(b.target) : null;
        if (now && suspects.includes(now)) suspects.unshift(now); else { this.shout(a, b, suspects[0]); return; }
      }
      // It takes a moment to react.
      if (b.goal !== "chase") {
        b.target = suspects[0].id;
        this.shout(a, b, suspects[0]);
        return;
      }
      Object.assign(b, { goal: "chase", target: suspects[0].id, seen: { ...suspects[0].pos }, until: 6, run: true });
      this.go(a, suspects[0].pos);
      return;
    }
    b.noticed = 0;
    if (b.goal === "shout") { this.shout(a, b, b.target ? this.actor(b.target) : null); return; }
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
    if (b.path.length) return;
    b.goal = "patrol";
    if ((b.rest ?? 0) > 0) return;
    b.rest = 1.2 + this.random() * 1.8;
    this.wander(a);
  }
}

export const guilty = (a: Player) => Boolean(a.carrying || a.pending);
const nearest2 = (list: Actor[], to: Vec): Vec => nearest(list.map((a) => a.pos), to);
export const nearest = (list: Vec[], to: Vec) => list.reduce((a, b) => (dist(a, to) <= dist(b, to) ? a : b));

/** Final standings: players by winnings, and which side earned more together. */
export function standings(state: GameState) {
  const players = [...state.actors].sort((a, b) => b.earned - a.earned || a.warnings - b.warnings);
  const total = (role: Role) => players.filter((p) => p.role === role).reduce((s, p) => s + p.earned, 0);
  const patrol = total("patrol"), rascal = total("rascal");
  return { players, patrol, rascal, winner: patrol === rascal ? null : patrol > rascal ? ("patrol" as const) : ("rascal" as const) };
}
