import { CONFIG, celebrationSeconds } from "./config.ts";
import { FLAG, cleanName, type OwnState, type RoomEvent, type Row, type Seen, type ToClient, type ToServer } from "./protocol.ts";
import type { Role, Vec } from "./rules.ts";
import { Sim, standings, type Actor, type GameEvent, type GameMap } from "./sim.ts";

/** One connected browser. */
export interface Wire { send(m: ToClient): void; close(): void }
interface Member {
  key: string; id: string; name: string; role: Role; wire: Wire | null; gone: number;
  /** Metres this player may still move, topped up over time: stops teleporting without punishing hiccups. */
  reach: number; alias: Map<string, number>; places: string; quota: number;
  /** This player in this round on the leaderboard, and the winnings passed on so far; -1 before anything was. */
  score: string; told: number;
  /** Where this player would like to start. */
  wish: Vec | null;
}
/** Winnings of one player in one round so far; the same id again replaces the earlier amount. */
export interface Result { id: string; key: string; name: string; money: number }

const TICK = 1 / 20, NEXT_ROUND = 25, KEEP_PLACE = 45, KEEP_WAITING = 180;
const round1 = (v: number) => Math.round(v * 10) / 10, round2 = (v: number) => Math.round(v * 100) / 100;

/** A group of players sharing rounds. Does not know what carries its messages, so it can be tested and moved. */
export class Room {
  private sim: Sim | null = null;
  private members = new Map<string, Member>();
  private counter = 0;
  private freeze = 0;
  private sinceFull = Infinity;
  private pause = 0;
  private serial = 0;
  /** Friends are gathering; there is no round yet. */
  private waiting = false;

  constructor(readonly code: string, private map: GameMap, private centres: Vec[], private scored: (r: Result[]) => void = () => {}, private random: () => number = Math.random) {}

  get humans() { return [...this.members.values()].filter((m) => m.wire).length; }
  /** False when nobody is left and the room can go to sleep. */
  get active() { return this.members.size > 0; }

  join(wire: Wire, hello: Extract<ToServer, { t: "hi" }>): string | null {
    const name = cleanName(hello.name), key = typeof hello.key === "string" && /^[\w-]{8,64}$/.test(hello.key) ? hello.key : null;
    if (!name || !key || (hello.role !== "patrol" && hello.role !== "rascal")) { wire.send({ t: "sorry", why: "Something is wrong with your name. Please try another." }); return null; }
    const wish = Array.isArray(hello.wish) && hello.wish.every(Number.isFinite) ? { x: hello.wish[0], y: hello.wish[1] } : null;
    let m = this.members.get(key);
    if (m) {
      // The same player again, after losing the connection or from a second tab: the newest one counts.
      if (m.wire && m.wire !== wire) { m.wire.send({ t: "sorry", why: "You are playing in another window now." }); m.wire.close(); }
      Object.assign(m, { wire, gone: 0, places: "", alias: new Map() });
    } else {
      if (!this.sim && !this.waiting) { if (hello.lobby && !this.code.startsWith("pub-")) this.waiting = true; else this.newRound(wish); }
      if (this.members.size >= CONFIG.maxPerRole * 2) { wire.send({ t: "sorry", why: "This room is full." }); return null; }
      const free = (n: string) => ![...this.members.values()].some((o) => o.name.toLowerCase() === n.toLowerCase());
      let unique = name;
      for (let i = 2; !free(unique); i++) unique = `${name.slice(0, 13)} ${i}`;
      m = { key, id: `p${++this.serial}`, name: unique, role: hello.role, wire, gone: 0, reach: 8, alias: new Map(), places: "", quota: 40, score: crypto.randomUUID(), told: -1, wish };
      if (this.waiting) { this.members.set(key, m); this.gathering(); return key; }
      if (!this.seat(m, wish)) { wire.send({ t: "sorry", why: "This room is full." }); return null; }
      this.members.set(key, m);
      this.score(m); // on the leaderboard from the start, even without winnings
    }
    if (this.waiting) this.gathering(); else this.greet(m);
    return key;
  }

  /** Tell everybody who is waiting; whoever has been there longest may start. */
  private gathering() {
    const all = [...this.members.values()];
    for (const m of all) m.wire?.send({ t: "wait", people: all.map((o) => ({ name: o.name, role: o.role, me: o === m })) });
  }
  private begin() {
    const all = [...this.members.values()];
    this.waiting = false;
    this.newRound(all[0].wish);
    for (const m of all) this.seat(m, m === all[0] ? m.wish : null);
    for (const m of all) { this.greet(m); this.score(m); }
  }

  /** Give a member a place in the round; the other team when the wanted one is full. */
  private seat(m: Member, wish: Vec | null) {
    if (this.sim!.addHuman(m.id, m.name, m.role, wish)) return true;
    m.role = m.role === "patrol" ? "rascal" : "patrol";
    return Boolean(this.sim!.addHuman(m.id, m.name, m.role, wish));
  }
  private greet(m: Member) {
    const a = this.sim!.actor(m.id);
    m.wire?.send({ t: "round", role: m.role, name: m.name, room: this.code, at: [round2(a.pos.x), round2(a.pos.y), round2(a.z)], left: this.sim!.state.left, humans: this.humans });
    this.rows(m);
  }

  drop(key: string, wire: Wire, forGood = false) {
    const m = this.members.get(key);
    if (!m || m.wire !== wire) return;
    m.wire = null;
    m.gone = forGood ? (this.waiting ? KEEP_WAITING : KEEP_PLACE) : 0.001;
    const a = this.sim?.actor(m.id);
    if (a) { a.speed = 0; a.hold = false; }
  }

  private newRound(wish: Vec | null) {
    this.sim = new Sim(this.map, { centre: wish ?? this.centres[Math.floor(this.random() * this.centres.length)], humans: [] }, this.random);
    this.pause = this.freeze = 0;
    this.sinceFull = Infinity;
  }

  message(key: string, msg: ToServer) {
    const m = this.members.get(key), sim = this.sim, a = m && sim?.actor(m.id);
    if (this.waiting && m && msg?.t === "start") { if (m === this.members.values().next().value) this.begin(); return; }
    if (!m || !sim || !a || m.quota-- < 0 || typeof msg !== "object" || !msg) return;
    if (msg.t === "m") {
      if (![msg.x, msg.y, msg.z, msg.s, msg.w].every(Number.isFinite) || this.freeze > 0) return;
      const d = Math.hypot(msg.x - a.pos.x, msg.y - a.pos.y);
      if (d > m.reach) { m.wire?.send({ t: "put", at: [round2(a.pos.x), round2(a.pos.y), round2(a.z)] }); return; }
      m.reach -= d;
      if (m.told < 0 && d > 0.05) this.score(m); // a next round counts once somebody really plays it
      sim.move(m.id, msg.x, msg.y, Math.max(-8, Math.min(12, msg.z)), Math.max(0, Math.min(sim.topSpeed(a), msg.s)), msg.w);
    } else if (this.freeze > 0) return;
    else if (msg.t === "hold") sim.hold(m.id, Boolean(msg.on));
    else if (msg.t === "buy") { if (Object.hasOwn(CONFIG.fireworks, msg.kind)) sim.buy(m.id, msg.kind); }
    else if (msg.t === "bike") sim.bike(m.id);
    else if (msg.t === "catch" && a.role === "patrol") sim.catch(m.id);
  }

  /** Call twenty times a second. */
  tick(dt = TICK) {
    const sim = this.sim;
    if (this.waiting) {
      const before = this.members.size;
      for (const m of this.members.values()) m.quota = Math.min(40, m.quota + dt * 2);
      for (const m of [...this.members.values()]) if (m.gone && (m.gone += dt) > KEEP_WAITING) this.members.delete(m.key);
      if (!this.members.size) this.waiting = false; else if (this.members.size < before) this.gathering();
      return;
    }
    if (!sim) return;
    this.counter++;
    for (const m of [...this.members.values()]) {
      m.quota = Math.min(40, m.quota + dt * 25);
      const a = sim.actor(m.id);
      if (a) m.reach = Math.min(9, m.reach + sim.topSpeed(a) * 1.3 * dt);
      if (m.gone && (m.gone += dt) > KEEP_PLACE) { sim.removeHuman(m.id); this.members.delete(m.key); }
    }
    if (!this.members.size) { this.sim = null; return; }
    if (sim.state.over) {
      if ((this.pause -= dt) <= 0) this.again();
      return;
    }
    this.sinceFull += dt;
    if (this.freeze > 0) this.freeze -= dt;
    else for (const e of sim.tick(dt)) this.tell(e);
    for (const m of this.members.values()) if ((sim.actor(m.id)?.earned ?? 0) > Math.max(0, m.told)) this.score(m);
    if (this.counter % 2 === 0) for (const m of this.members.values()) if (m.wire) this.show(m);
    if (this.counter % 40 === 0) for (const m of this.members.values()) this.rows(m);
  }

  private again() {
    this.newRound(null);
    for (const m of this.members.values()) { m.alias = new Map(); m.places = ""; m.reach = 9; m.score = crypto.randomUUID(); m.told = -1; this.seat(m, null); }
    for (const m of this.members.values()) this.greet(m);
  }

  private tell(e: GameEvent) {
    const sim = this.sim!;
    if (e.type === "launched") {
      // The show stops the game for everybody, so it takes one of the people to be near it.
      const close = [...this.members.values()].some((m) => { const a = sim.actor(m.id); return m.wire && a && Math.hypot(a.pos.x - e.at.x, a.pos.y - e.at.y) <= CONFIG.celebrationRange; });
      const view = close && this.sinceFull >= CONFIG.celebrationCooldown ? "full" as const : "sky" as const;
      if (view === "full") { this.freeze = celebrationSeconds(e.kind); this.sinceFull = 0; }
      for (const m of this.members.values()) m.wire?.send({ t: "party", at: e.at, kind: e.kind, view });
    }
    if (e.type === "over") {
      this.pause = NEXT_ROUND;
      for (const m of this.members.values()) m.wire?.send({ t: "over", rows: this.table(m), next: NEXT_ROUND });
      return;
    }
    const name = (id: string) => sim.nameOf(id);
    for (const m of this.members.values()) {
      if (e.type === "report" && m.role !== "patrol") continue;
      if (e.type === "spotted" && e.by !== m.id && e.id !== m.id) continue;
      if (e.type === "escaped" && e.id !== m.id) continue;
      const who = (id: string) => (id === m.id ? "me" : name(id));
      // Launches are known to everybody, but not by whom.
      const told = e.type === "launched" ? { ...e, id: e.id === m.id ? "me" : "" } : "by" in e ? { ...e, by: who(e.by), id: who(e.id) } : "id" in e ? { ...e, id: who(e.id) } : e;
      m.wire?.send({ t: "e", e: told as RoomEvent });
    }
  }

  /** Pass on what a player has won, right away, so it also counts for those who leave early. */
  private score(m: Member) {
    m.told = this.sim!.actor(m.id)?.earned ?? 0;
    this.scored([{ id: m.score, key: m.key, name: m.name, money: m.told }]);
  }
  private table(m: Member): Row[] {
    return standings(this.sim!.state).players.map((p) => ({ name: p.name, role: p.role, earned: p.earned, money: p.money, me: p.id === m.id, bot: p.bot }));
  }
  private rows(m: Member) { m.wire?.send({ t: "rows", rows: this.table(m), humans: this.humans }); }

  /** Everything this player may know right now, and nothing else. */
  private show(m: Member) {
    const sim = this.sim!, me = sim.actor(m.id), s = sim.state;
    if (!me) return;
    const seen: Seen[] = [];
    for (const a of s.actors) {
      const d = Math.hypot(a.pos.x - me.pos.x, a.pos.y - me.pos.y);
      if (a === me || d > 180 || (d > 12 && !sim.inView(me, a))) continue;
      // Uniforms and rucksacks are there for all to see; who a passer-by is, is not.
      // Numbers are dealt out per viewer, so they say nothing about who somebody is.
      if (!m.alias.has(a.id)) m.alias.set(a.id, m.alias.size + 1);
      const known = sim.sees(me, a), loaded = sim.suspects(me, a) || (known && a.role === me.role && Boolean(a.carrying));
      const flags = (a.onBike ? FLAG.bike : 0) | (a.igniting !== null ? FLAG.crouch : 0) | (known ? FLAG.known : 0) | (loaded ? FLAG.loaded : 0) | (a.role === "patrol" ? FLAG.patrol : 0) | (a.carrying ? FLAG.pack : 0);
      const row: Seen = [m.alias.get(a.id)!, round2(a.pos.x), round2(a.pos.y), round1(a.z), round2(a.yaw % (Math.PI * 2)), round1(a.speed), flags];
      if (known) row.push(a.name);
      seen.push(row);
    }
    const chase = sim.tracked(me).map((a): [string, number, number] => [a.name, round1(a.pos.x), round1(a.pos.y)]);
    const mates = [...this.members.values()].filter((o) => o !== m && o.role === m.role && !o.gone).map((o) => sim.actor(o.id)).filter(Boolean).map((a): [string, number, number] => [a.name, round1(a.pos.x), round1(a.pos.y)]);
    // First where things are: whoever has just bought fireworks has to know at the same moment where to light them.
    const rascal = m.role === "rascal", places = { pickups: rascal ? s.pickups : [], spots: me.spots, alerts: s.alerts.filter((a) => a.kind === "launch" || !rascal) };
    const now = JSON.stringify([places.pickups, places.spots, places.alerts.map((a) => a.at)]);
    if (now !== m.places) { m.places = now; m.wire!.send({ t: "places", ...places }); }
    m.wire!.send({ t: "s", left: round1(s.left), me: own(me), seen, ...(chase.length ? { chase } : {}), ...(mates.length ? { mates } : {}) });
  }
}

function own(a: Actor): OwnState {
  const { money, warnings, penalty, carrying, igniting, pending, tired, earned, catches, hasBike, onBike } = a;
  return { money, warnings, penalty: round1(penalty), carrying, igniting: igniting === null ? null : round2(igniting), pending, stamina: round2(a.stamina), tired, earned, catches, hasBike, onBike, grace: round1(a.grace) };
}
