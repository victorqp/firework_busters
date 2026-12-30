import { CONFIG, type Firework } from "../shared/config.ts";
import { FLAG, type Row, type ToClient, type ToServer } from "../shared/protocol.ts";
import { distance, newPlayer, priceFor, type Role, type Vec } from "../shared/rules.ts";
import type { Actor, GameEvent, GameState, Sim } from "../shared/sim.ts";

/** What a round offers to the screen, whether it runs in this browser or on a server. */
export type Round = Pick<Sim, "state" | "actor" | "nameOf" | "board" | "sees" | "suspects" | "topSpeed" | "dealerNear" | "spotNear" | "catchable" | "tracked" | "mates" | "uniform" | "rucksack" | "move" | "buy" | "hold" | "bike" | "catch" | "tick">;

export interface Waiting { name: string; role: Role; me: boolean }

const KEY = "firework-busters.player";
/** Identifies this browser to the server, to get back into a round and to keep one line on the leaderboard. */
export function playerKey(): string {
  let key: string | null = null;
  try { key = localStorage.getItem(KEY); } catch { /* private mode */ }
  if (!key || !/^[\w-]{8,64}$/.test(key)) {
    key = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    try { localStorage.setItem(KEY, key); } catch { /* only for this visit */ }
  }
  return key;
}
/**
 * Reserve a nickname, or with its PIN take back one's own on another device. Says "taken" when somebody else
 * has it, "locked" when a PIN would open it; without a connection one can play on.
 */
export async function claimName(region: string, name: string, pin = ""): Promise<"ok" | "taken" | "locked" | "wrong" | "wait"> {
  try {
    const res = await fetch(`./api/name?region=${region}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: playerKey(), name, ...(pin ? { pin } : {}) }), signal: AbortSignal.timeout?.(4000) });
    if (res.status === 409) return (await res.text()) === "Locked" ? "locked" : "taken";
    if (res.status === 403) return "wrong";
    if (res.status === 429 && pin) return "wait";
    const { key } = res.ok ? await res.json() : { key: "" };
    // From now on this browser is the same player as the other one.
    if (typeof key === "string" && /^[\w-]{8,64}$/.test(key)) localStorage.setItem(KEY, key);
    return "ok";
  } catch { return pin ? "wait" : "ok"; }
}
/** Set the PIN that opens this player's nickname elsewhere. */
export async function savePin(region: string, name: string, pin: string): Promise<boolean> {
  try { return (await fetch(`./api/pin?region=${region}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: playerKey(), name, pin }) })).ok; } catch { return false; }
}
export const newRoomCode = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
export async function findRoom(region: string): Promise<string> {
  const res = await fetch(`./api/find?region=${region}`);
  if (!res.ok) throw new Error("offline");
  return (await res.json()).room;
}

const blank = (id: string, role: Role): Actor => ({ ...newPlayer(id, role, { x: 0, y: 0 }), name: "", bot: false, z: 0, yaw: 0, stamina: 1, tired: false, earned: 0, catches: 0, launches: 0, hold: false, grace: 0, brain: null, tracks: [], bored: 0, patience: 0 });

/** A round that runs on the server. Only holds what the server chose to tell this player. */
export class OnlineRound implements Round {
  state: GameState = { left: CONFIG.roundSeconds, zone: { x: 0, y: 0 }, actors: [], pickups: [], spots: [], stays: [], used: [], alerts: [], over: false };
  readonly me: Actor;
  humans = 1;
  rows: Row[] = [];
  /** Where the server put the player: at the start, in a new round, or after an impossible move. */
  onPut: (at: [number, number, number]) => void = () => {};
  onNewRound: () => void = () => {};
  onParty: (at: Vec, kind: Firework, view: "full" | "inset") => void = () => {};
  onOver: (rows: Row[], next: number) => void = () => {};
  onTrouble: (text: string, final: boolean) => void = () => {};
  private chase: Actor[] = [];
  private team: { name: string; x: number; y: number }[] = [];
  private events: GameEvent[] = [];
  private known = new Map<string, { seen: boolean; loaded: boolean; uniform: boolean; pack: boolean }>();
  private ws: WebSocket | null = null;
  private wait = 0;
  private sent = "";
  private idle = 0;
  private tries = 0;
  private closed = false;
  private lobby: ((r: OnlineRound, people: Waiting[]) => void) | null = null;
  private waiting = false;
  private started: ((ok: OnlineRound) => void) | null = null;
  private refused: ((why: Error) => void) | null = null;

  private constructor(private region: string, readonly room: string, private hello: { name: string; role: Role; wish: Vec | null }) {
    this.me = blank("me", hello.role);
    this.state.actors.push(this.me);
  }

  /** Joins a room and resolves once a round runs. With `lobby`, friends can gather first; it hears who is there. */
  static connect(region: string, room: string, hello: { name: string; role: Role; wish: Vec | null }, lobby?: (r: OnlineRound, people: Waiting[]) => void): Promise<OnlineRound> {
    const r = new OnlineRound(region, room, hello);
    r.lobby = lobby ?? null;
    return new Promise((ok, no) => {
      r.started = ok;
      r.refused = no;
      r.open();
      setTimeout(() => { if (r.started && !r.waiting) { r.leave(); no(new Error("The server does not answer. Please try again.")); } }, 12_000);
    });
  }

  private open() {
    const url = new URL(`./api/play?region=${this.region}&room=${this.room}`, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = (this.ws = new WebSocket(url));
    ws.onopen = () => {
      const { name, role, wish } = this.hello;
      this.post({ t: "hi", key: playerKey(), name, role, wish: wish ? [wish.x, wish.y] : null, ...(this.lobby && this.started ? { lobby: true } : {}) });
    };
    ws.onmessage = (e) => { if (ws === this.ws) this.hear(JSON.parse(e.data)); };
    ws.onclose = () => {
      if (ws !== this.ws || this.closed) return;
      if (this.started && !this.waiting && this.tries > 1) { this.closed = true; this.refused?.(new Error("Cannot reach the server. Check your connection.")); return; }
      if (!this.started) this.onTrouble("Connection lost. Trying to get you back in", false);
      // Try soon, then less and less often; the place is kept for 45 seconds.
      setTimeout(() => { if (!this.closed) this.open(); }, Math.min(5000, 400 * 1.7 ** this.tries++));
    };
  }
  private post(m: ToServer) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }

  /** Let the round begin, for the one who opened the room. */
  begin() { this.post({ t: "start" }); }
  side(role: Role) { this.hello.role = role; this.post({ t: "side", role }); }
  /** Leave for good; a bot takes over soon. */
  leave() { this.closed = true; this.post({ t: "bye" }); this.ws?.close(); }

  private hear(m: ToClient) {
    const s = this.state;
    if (m.t === "wait") { this.tries = 0; this.waiting = true; this.lobby?.(this, m.people); return; }
    if (m.t === "round") {
      this.tries = 0;
      const fresh = s.over || Boolean(this.started);
      Object.assign(this.me, { role: m.role, name: m.name, pos: { x: m.at[0], y: m.at[1] }, z: m.at[2] });
      Object.assign(s, { left: m.left, over: false, actors: [this.me], alerts: [] });
      this.known.clear();
      this.humans = m.humans;
      if (this.started) { this.started(this); this.started = null; } else { this.onPut(m.at); if (fresh) this.onNewRound(); }
    } else if (m.t === "s") {
      s.left = m.left;
      Object.assign(this.me, m.me);
      this.team = (m.mates ?? []).map(([name, x, y]) => ({ name, x, y }));
      this.chase = (m.chase ?? []).map(([name, x, y]) => ({ ...blank(name, this.me.role === "patrol" ? "rascal" : "patrol"), name, pos: { x, y } }));
      const here = new Set<string>();
      for (const [n, x, y, z, yaw, speed, flags, name] of m.seen) {
        const id = `#${n}`, seen = Boolean(flags & FLAG.known);
        here.add(id);
        let a = s.actors.find((o) => o.id === id);
        if (!a) s.actors.push((a = blank(id, this.me.role)));
        Object.assign(a, { pos: { x, y }, z, yaw, speed, onBike: Boolean(flags & FLAG.bike), igniting: flags & FLAG.crouch ? 1 : null });
        if (seen) { a.name = name ?? a.name; a.role = flags & FLAG.patrol ? "patrol" : "rascal"; }
        this.known.set(id, { seen, loaded: Boolean(flags & FLAG.loaded), uniform: Boolean(flags & FLAG.patrol), pack: Boolean(flags & FLAG.pack) });
      }
      s.actors = s.actors.filter((a) => a === this.me || here.has(a.id));
    } else if (m.t === "places") Object.assign(s, { pickups: m.pickups, spots: m.spots, alerts: m.alerts });
    else if (m.t === "rows") { this.rows = m.rows; this.humans = m.humans; }
    else if (m.t === "e") this.events.push(m.e);
    else if (m.t === "party") this.onParty(m.at, m.kind, m.view);
    else if (m.t === "put") this.onPut(m.at);
    else if (m.t === "over") { s.over = true; s.left = 0; this.rows = m.rows; this.onOver(m.rows, m.next); }
    else if (m.t === "sorry") {
      this.closed = true;
      if (this.started) { this.started = null; this.refused?.(new Error(m.why)); } else this.onTrouble(m.why, true);
    }
  }

  tracked() { return this.chase; }
  mates() { return this.team; }
  uniform(a: Actor) { return Boolean(this.known.get(a.id)?.uniform); }
  rucksack(a: Actor) { return Boolean(this.known.get(a.id)?.pack); }
  actor(id: string) { return this.state.actors.find((a) => a.id === id)!; }
  nameOf(id: string) { return id === "me" ? "You" : id || "Somebody"; }
  board() {
    const players = this.rows.map((r, i) => ({ ...blank(r.me ? "me" : `row${i}`, r.role), name: r.name, bot: r.bot, earned: r.earned, money: r.money }));
    const total = (role: Role) => players.filter((p) => p.role === role).reduce((sum, p) => sum + p.earned, 0), patrol = total("patrol"), rascal = total("rascal");
    return { players, patrol, rascal, winner: patrol === rascal ? null : patrol > rascal ? ("patrol" as const) : ("rascal" as const) };
  }
  sees(_: Actor, target: Actor) { return Boolean(this.known.get(target.id)?.seen); }
  suspects(_: Actor, target: Actor) { return Boolean(this.known.get(target.id)?.loaded) && target.role === "rascal"; }
  topSpeed(a: Actor) { return a.onBike ? CONFIG.bikeSpeed : a.penalty > 0 ? CONFIG.walkSpeed : a.tired ? CONFIG.tiredSpeed : CONFIG.runSpeed; }
  dealerNear(a: Actor) { return this.state.pickups.some((p) => distance(p, a.pos) < CONFIG.buyRange); }
  spotNear(a: Actor) { return this.state.spots.some((p) => distance(p, a.pos) < CONFIG.igniteRange); }
  catchable(by: Actor) { return this.state.actors.find((a) => a !== by && a.role === "rascal" && this.sees(by, a) && distance(a.pos, by.pos) <= CONFIG.catchRange + 0.3) ?? null; }

  move(_: string, x: number, y: number, z: number, speed: number, yaw: number) {
    Object.assign(this.me, { pos: { x, y }, z, speed, yaw });
  }
  buy(_: string, kind: Firework) {
    const ok = this.dealerNear(this.me) && !this.me.carrying && !this.me.pending && this.me.penalty <= 0 && this.me.money >= priceFor(this.me, kind);
    if (ok) this.post({ t: "buy", kind });
    return ok;
  }
  hold(_: string, on: boolean) { this.post({ t: "hold", on }); }
  bike() {
    const { me } = this, ok = me.penalty <= 0 && me.igniting === null && (me.hasBike || me.money >= CONFIG.bikePrice);
    if (ok) this.post({ t: "bike" });
    return ok;
  }
  catch() { this.post({ t: "catch" }); }

  /** Report the own position ten times a second while moving, and hand over what happened. */
  tick(dt: number): GameEvent[] {
    const { me, state } = this;
    if (!state.over) state.left = Math.max(0, state.left - dt);
    this.idle += dt;
    if ((this.wait -= dt) <= 0) {
      this.wait = 0.1;
      const r = (v: number) => Math.round(v * 100) / 100, m: ToServer = { t: "m", x: r(me.pos.x), y: r(me.pos.y), z: r(me.z), s: r(me.speed), w: r(me.yaw % (Math.PI * 2)) }, text = JSON.stringify(m);
      // Standing still costs nothing; a sign of life now and then keeps the connection open.
      if (text !== this.sent || this.idle > 15) { this.sent = text; this.idle = 0; this.post(m); }
    }
    return this.events.splice(0) as GameEvent[];
  }
}
