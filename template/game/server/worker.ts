/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from "cloudflare:workers";
import { CONFIG } from "../shared/config.ts";
import { cleanName, sameName, type ToClient, type ToServer } from "../shared/protocol.ts";
import { Room, type Result, type Wire } from "../shared/room.ts";
import { unpackRules, type RulesFile } from "../shared/rulesfile.ts";
import { ranking, SOLO_MONEY_PER_HOUR, SOLO_PER_HOUR, validSolo, type SoloRound } from "../shared/scores.ts";

interface Env { ASSETS: Fetcher; ROOMS: DurableObjectNamespace<GameRoom>; LOBBY: DurableObjectNamespace<Lobby>; BOARD: DurableObjectNamespace<Board> }

const PUBLIC = "pub-", CODE = /^(pub-)?[a-z0-9]{4,8}$/, REGION = /^[a-z0-9-]{1,40}$/;

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url), region = url.searchParams.get("region") ?? CONFIG.defaultRegion;
    if (!REGION.test(region)) return new Response("Unknown region", { status: 400 });
    if (url.pathname === "/api/find") return Response.json({ room: await env.LOBBY.get(env.LOBBY.idFromName(region)).find() });
    if (url.pathname === "/api/scores") return Response.json(await env.BOARD.get(env.BOARD.idFromName(CONFIG.leaderboard)).top(req.headers.get("x-player") ?? ""));
    if (url.pathname === "/api/solo") return solo(req, env, region);
    if (url.pathname === "/api/name") return claim(req, env, region);
    if (url.pathname === "/api/pin") return pin(req, env, region);
    if (url.pathname === "/api/play") {
      const room = (url.searchParams.get("room") ?? "").toLowerCase();
      if (!CODE.test(room)) return new Response("Bad room code", { status: 400 });
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
      return env.ROOMS.get(env.ROOMS.idFromName(`${region}/${room}`)).fetch(req);
    }
    if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

/** Reserve a nickname for a player. 409 when somebody else has it. */
async function claim(req: Request, env: Env, region: string): Promise<Response> {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  if (!(await known(env, region))) return new Response("Unknown region", { status: 400 });
  const text = await req.text();
  let ask: { key?: unknown; name?: unknown; pin?: unknown } | null = null;
  if (text.length < 300) try { ask = JSON.parse(text); } catch { /* refused below */ }
  const name = cleanName(ask?.name), key = ask?.key;
  if (!name || typeof key !== "string" || !/^[\w-]{8,64}$/.test(key)) return new Response("Not a valid name", { status: 400 });
  const board = env.BOARD.get(env.BOARD.idFromName(CONFIG.leaderboard)), answer = await board.claim(key, name, req.headers.get("cf-connecting-ip") ?? "");
  if (answer === "taken" && typeof ask?.pin === "string") {
    const own = await board.unlock(name, ask.pin);
    return own === "wait" ? new Response("Too many tries", { status: 429 }) : own ? Response.json({ ok: true, key: own }) : new Response("Wrong PIN", { status: 403 });
  }
  if (answer === "taken" && (await board.locked(name))) return new Response("Locked", { status: 409 });
  return answer === "busy" ? new Response("Too many names", { status: 429 }) : answer === "taken" ? new Response("Taken", { status: 409 }) : Response.json({ ok: true });
}
/** Set the PIN with which a player can use their nickname in another browser. */
async function pin(req: Request, env: Env, region: string): Promise<Response> {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  if (!(await known(env, region))) return new Response("Unknown region", { status: 400 });
  const text = await req.text();
  let ask: { key?: unknown; name?: unknown; pin?: unknown } | null = null;
  if (text.length < 300) try { ask = JSON.parse(text); } catch { /* refused below */ }
  const name = cleanName(ask?.name), key = ask?.key;
  if (!name || typeof key !== "string" || !/^[\w-]{8,64}$/.test(key) || typeof ask?.pin !== "string" || !/^\d{4}$/.test(ask.pin)) return new Response("Not a valid PIN", { status: 400 });
  return (await env.BOARD.get(env.BOARD.idFromName(CONFIG.leaderboard)).lock(key, name, ask.pin)) ? Response.json({ ok: true }) : new Response("Not your name", { status: 409 });
}
/** Whether a region exists: the server answers with a page when there is no such file. */
const known = async (env: Env, region: string) => Boolean((await env.ASSETS.fetch(new Request(`https://assets/${region}/rules.json`, { method: "HEAD" }))).headers.get("content-type")?.includes("json"));

/** Take in the winnings of a solo round. 4xx other than 429 means: do not send this one again. */
async function solo(req: Request, env: Env, region: string): Promise<Response> {
  if (req.method !== "POST") return new Response("Use POST", { status: 405 });
  if (!(await known(env, region))) return new Response("Unknown region", { status: 400 });
  const text = await req.text();
  let round: unknown = null;
  if (text.length < 500) try { round = JSON.parse(text); } catch { /* refused below */ }
  if (!validSolo(round) || !cleanName(round.name)) return new Response("Not a valid round", { status: 400 });
  const taken = await env.BOARD.get(env.BOARD.idFromName(CONFIG.leaderboard)).solo(round, req.headers.get("cf-connecting-ip") ?? "");
  return taken ? Response.json({ ok: true }) : new Response("Too many rounds", { status: 429 });
}

/** The last map that was opened. Rooms in the same process share it, because memory there is limited to 128 MB. */
let latest: ({ region: string } & ReturnType<typeof unpackRules>) | null = null;

/** One room of players. Lives as long as somebody is in it. */
export class GameRoom extends DurableObject<Env> {
  private room: Promise<Room> | null = null;
  private clock: ReturnType<typeof setInterval> | null = null;

  private open(region: string, code: string): Promise<Room> {
    return (this.room ??= (async () => {
      if (latest?.region !== region) {
        const res = await this.env.ASSETS.fetch(new Request(`https://assets/${region}/rules.json`));
        if (!res.ok) throw new Error(`No rules for ${region}`);
        latest = { region, ...unpackRules((await res.json()) as RulesFile) };
      }
      const { map, centres } = latest, board = this.env.BOARD.get(this.env.BOARD.idFromName(CONFIG.leaderboard));
      return new Room(code, map, centres, (r) => this.ctx.waitUntil(board.record(r)));
    })().catch((err) => { this.room = null; throw err; }));
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url), region = url.searchParams.get("region") ?? CONFIG.defaultRegion, code = url.searchParams.get("room")!.toLowerCase();
    const room = await this.open(region, code), [theirs, ours] = Object.values(new WebSocketPair());
    ours.accept();
    let key: string | null = null;
    const wire: Wire = {
      send: (m: ToClient) => { try { ours.send(JSON.stringify(m)); } catch { /* already closed; the close event follows */ } },
      close: () => { try { ours.close(1000, "replaced"); } catch { /* already closed */ } },
    };
    ours.addEventListener("message", (e) => {
      if (typeof e.data !== "string" || e.data.length > 400) return;
      let msg: ToServer;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg?.t === "hi") { if (!key) { key = room.join(wire, msg); if (key) this.start(room, region, code); else ours.close(1008, "refused"); } }
      else if (key && msg?.t === "bye") room.drop(key, wire, true);
      else if (key) room.message(key, msg);
    });
    const gone = () => { if (key) room.drop(key, wire); this.report(room, region, code); };
    ours.addEventListener("close", gone);
    ours.addEventListener("error", gone);
    return new Response(null, { status: 101, webSocket: theirs });
  }

  private start(room: Room, region: string, code: string) {
    this.report(room, region, code);
    if (this.clock) return;
    let last = Date.now(), n = 0, owed = 0;
    this.clock = setInterval(() => {
      const now = Date.now();
      // Keep the pace of real time, but do not try to make up for a long stall.
      owed = Math.min(0.5, owed + (now - last) / 1000);
      last = now;
      while (owed >= 0.05) { owed -= 0.05; room.tick(0.05); }
      if (++n % 300 === 0) this.report(room, region, code);
      if (!room.active) { clearInterval(this.clock!); this.clock = null; this.report(room, region, code); }
    }, 50);
  }

  private report(room: Room, region: string, code: string) {
    if (code.startsWith(PUBLIC)) this.ctx.waitUntil(this.env.LOBBY.get(this.env.LOBBY.idFromName(region)).report(code, room.humans));
  }
}

/** Sends new players to a public room that has company but is not full. */
export class Lobby extends DurableObject<Env> {
  private rooms = new Map<string, { humans: number; at: number }>();

  report(code: string, humans: number) {
    if (humans) this.rooms.set(code, { humans, at: Date.now() }); else this.rooms.delete(code);
  }
  find(): string {
    for (const [code, r] of this.rooms) if (Date.now() - r.at > 60_000) this.rooms.delete(code);
    const best = [...this.rooms].filter(([, r]) => r.humans < 16).sort((a, b) => b[1].humans - a[1].humans)[0];
    if (best) { best[1].humans++; return best[0]; }
    const code = PUBLIC + Math.random().toString(36).slice(2, 7).padEnd(4, "0");
    this.rooms.set(code, { humans: 1, at: Date.now() }); // the next one to ask joins the same room
    return code;
  }
}

/** A PIN is never stored as it is. */
async function scramble(pin: string, salt: string): Promise<string> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 50_000 }, base, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Nicknames and leaderboard, shared by everybody in all regions. */
export class Board extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS scores (key TEXT PRIMARY KEY, name TEXT NOT NULL, games INTEGER NOT NULL, money INTEGER NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS solo (key TEXT PRIMARY KEY, name TEXT NOT NULL, games INTEGER NOT NULL, money INTEGER NOT NULL)");
    // The money of each recent round, to add only what is new when a round is reported again.
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS rounds (id TEXT PRIMARY KEY, key TEXT NOT NULL, solo INTEGER NOT NULL, money INTEGER NOT NULL, at INTEGER NOT NULL)");
    ctx.storage.sql.exec("CREATE INDEX IF NOT EXISTS rounds_key ON rounds (key, at)");
    // Who has which nickname. Players from before this table keep theirs; the one with most money comes first.
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS names (name TEXT PRIMARY KEY, key TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS pins (key TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL)");
    if (!ctx.storage.sql.exec("SELECT 1 FROM names LIMIT 1").toArray().length)
      for (const r of ctx.storage.sql.exec<{ key: string; name: string }>("SELECT key, name FROM (SELECT * FROM scores UNION ALL SELECT * FROM solo) ORDER BY money DESC").toArray())
        ctx.storage.sql.exec("INSERT OR IGNORE INTO names VALUES (?, ?)", sameName(r.name), r.key);
  }
  /** Rounds per address in the last hour. Only in memory: addresses are never stored. */
  private senders = new Map<string, number[]>();
  /** Nicknames asked for per address in the last hour, so nobody can take them all. */
  private askers = new Map<string, number[]>();

  /** Give a player a nickname, unless somebody else has it. Their earlier one becomes free. */
  claim(key: string, name: string, address = ""): "ok" | "taken" | "busy" {
    const sql = this.ctx.storage.sql, id = sameName(name), owner = sql.exec<{ key: string }>("SELECT key FROM names WHERE name = ?", id).toArray()[0]?.key;
    if (owner === key) return "ok";
    if (owner) return "taken";
    if (address) {
      const hour = Date.now() - 3600_000;
      for (const [a, times] of this.askers) { const recent = times.filter((t) => t > hour); if (recent.length) this.askers.set(a, recent); else this.askers.delete(a); }
      const asked = this.askers.get(address) ?? [];
      if (asked.length >= 100) return "busy";
      this.askers.set(address, [...asked, Date.now()]);
    }
    sql.exec("DELETE FROM names WHERE key = ?", key);
    sql.exec("INSERT INTO names VALUES (?, ?)", id, key);
    return "ok";
  }
  private ownerOf(name: string) { return this.ctx.storage.sql.exec<{ key: string }>("SELECT key FROM names WHERE name = ?", sameName(name)).toArray()[0]?.key; }
  /** Whether a PIN would open this nickname. */
  locked(name: string) { return this.ctx.storage.sql.exec("SELECT 1 FROM pins WHERE key = ?", this.ownerOf(name) ?? "").toArray().length > 0; }
  async lock(key: string, name: string, pin: string): Promise<boolean> {
    if (this.claim(key, name) !== "ok") return false;
    const salt = crypto.randomUUID();
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO pins VALUES (?, ?, ?)", key, salt, await scramble(pin, salt));
    return true;
  }
  /** Wrong tries per nickname in the last hour. Four digits are only safe when guessing is slow. */
  private tries = new Map<string, number[]>();
  /** The key of the player with this nickname, for whoever knows the PIN. */
  async unlock(name: string, pin: string): Promise<string | null | "wait"> {
    const id = sameName(name), hour = Date.now() - 3600_000, wrong = (this.tries.get(id) ?? []).filter((t) => t > hour), key = this.ownerOf(name);
    if (wrong.length >= 6) return "wait";
    // Counted before the check, so that many tries at the same moment do not help.
    this.tries.set(id, [...wrong, Date.now()]);
    const row = this.ctx.storage.sql.exec<{ salt: string; hash: string }>("SELECT salt, hash FROM pins WHERE key = ?", key ?? "").toArray()[0];
    if (!key || !row || (await scramble(pin, row.salt)) !== row.hash) return null;
    this.tries.delete(id);
    return key;
  }
  /** The name to show for a player who may not have reserved theirs, such as after playing offline. */
  private nameFor(key: string, name: string): string {
    const had = this.ctx.storage.sql.exec<{ name: string }>("SELECT name FROM (SELECT * FROM scores UNION ALL SELECT * FROM solo) WHERE key = ? LIMIT 1", key).toArray()[0]?.name;
    if (had && sameName(had) === sameName(name)) return name; // two of the same from before names were reserved
    for (let i = 1; i < 100; i++) { const n = i === 1 ? name : `${name.slice(0, 13)} ${i}`; if (this.claim(key, n) === "ok") return n; }
    return had ?? name;
  }
  record(results: Result[], table: "scores" | "solo" = "scores") {
    const sql = this.ctx.storage.sql;
    for (const r of results) {
      const wanted = cleanName(r.name), money = Math.max(0, Math.round(r.money));
      if (!wanted) continue;
      const old = sql.exec<{ key: string; money: number }>("SELECT key, money FROM rounds WHERE id = ?", r.id).toArray()[0];
      if (old && (old.key !== r.key || money <= old.money)) continue;
      const name = this.nameFor(r.key, wanted);
      sql.exec("INSERT INTO rounds VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(id) DO UPDATE SET money = ?4", r.id, r.key, Number(table === "solo"), money, Date.now());
      // The latest nickname counts for both tables.
      sql.exec(`UPDATE ${table === "solo" ? "scores" : "solo"} SET name = ?2 WHERE key = ?1`, r.key, name);
      sql.exec(`INSERT INTO ${table} VALUES (?1, ?2, ?3, ?4) ON CONFLICT(key) DO UPDATE SET name = ?2, games = games + ?3, money = money + ?4`, r.key, name, old ? 0 : 1, money - (old?.money ?? 0));
    }
  }
  /** Take in a solo round, new or with more money than before. False when this player or address sent too much. */
  solo(r: SoloRound, address: string): boolean {
    const sql = this.ctx.storage.sql, now = Date.now(), hour = now - 3600_000;
    const old = sql.exec<{ money: number }>("SELECT money FROM rounds WHERE id = ?", r.id).toArray()[0];
    const sum = sql.exec<{ n: number; money: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(money), 0) AS money FROM rounds WHERE solo = 1 AND key = ? AND at > ?", r.key, hour).one();
    if (sum.money + r.money - (old?.money ?? 0) > SOLO_MONEY_PER_HOUR) return false;
    if (!old) {
      if (sum.n >= SOLO_PER_HOUR) return false;
      sql.exec("DELETE FROM rounds WHERE at < ?", now - 30 * 86400_000);
      for (const [a, times] of this.senders) { const recent = times.filter((t) => t > hour); if (recent.length) this.senders.set(a, recent); else this.senders.delete(a); }
      const sent = this.senders.get(address) ?? [];
      if (sent.length >= 200) return false;
      this.senders.set(address, [...sent, now]);
    }
    this.record([r], "solo");
    return true;
  }
  /** The best hundred, and the asker wherever they stand. Keys identify players and are never sent out. */
  top(key: string) {
    // Kept in two tables, since solo amounts are the player's word, but ranked together.
    const all = this.ctx.storage.sql.exec<{ key: string; name: string; games: number; money: number }>(
      "SELECT key, MAX(name) AS name, SUM(games) AS games, SUM(money) AS money FROM (SELECT * FROM scores UNION ALL SELECT * FROM solo) GROUP BY key").toArray();
    return ranking(all).filter((r, i) => i < 100 || (key && r.key === key)).map((r) => ({ name: r.name, games: r.games, money: r.money, place: r.place, me: Boolean(key) && r.key === key }));
  }
}
