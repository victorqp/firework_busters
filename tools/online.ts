/** Two players on a running server. Usage: tools/online.ts http://127.0.0.1:5173 [region] */
import { FLAG, type ToClient, type ToServer } from "../template/game/shared/protocol.ts";

const base = process.argv[2] ?? "http://127.0.0.1:5173";
const region = process.argv[3] ?? "meerhoven";
// Everybody who enters a game gets a line on the leaderboard, so test players do not belong on the real server.
if (!/\/\/(127\.0\.0\.1|localhost|192\.168\.)/.test(base)) throw new Error("Only for a server on your own network");
const check = (what: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) process.exitCode = 1; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Player {
  got: ToClient[] = []; bytes = 0; ws!: WebSocket; closed = false;
  constructor(readonly key: string, readonly name: string, readonly role: "patrol" | "rascal", readonly room: string) {}
  async connect() {
    this.ws = new WebSocket(`${base.replace("http", "ws")}/api/play?region=${region}&room=${this.room}`);
    this.ws.onmessage = (e) => { this.bytes += e.data.length; this.got.push(JSON.parse(e.data)); };
    this.ws.onclose = () => { this.closed = true; };
    await new Promise((ok, no) => { this.ws.onopen = ok; this.ws.onerror = no; });
    this.post({ t: "hi", key: this.key, name: this.name, role: this.role, wish: [430, -740] });
    for (let i = 0; i < 60 && !this.last("s"); i++) await sleep(50);
    return this;
  }
  post(m: ToServer) { this.ws.send(JSON.stringify(m)); }
  last<T extends ToClient["t"]>(t: T) { return this.got.filter((m) => m.t === t).at(-1) as Extract<ToClient, { t: T }> | undefined; }
}
const { room } = await (await fetch(`${base}/api/find?region=${region}`)).json(), id = Date.now().toString(36);
const again = (await (await fetch(`${base}/api/find?region=${region}`)).json()).room;
check(`the second visitor is sent to the same room (${room})`, room === again);
const t0 = Date.now(), ann = await new Player(`ann-${id}-key`, "Ann", "rascal", room).connect();
console.log(`     joined in ${Date.now() - t0} ms`);
const bob = await new Player(`bob-${id}-key`, "Bob", "patrol", room).connect();
check("both are in the round", ann.last("round")?.role === "rascal" && bob.last("round")?.role === "patrol");
check("ten players, two of them people", bob.last("rows")!.rows.length === 10 && bob.last("rows")!.rows.filter((r) => !r.bot).length === 2);
check("only the rascal knows the dealers and spots", ann.last("places")!.pickups.length === 3 && bob.last("places")!.spots.length === 0);
let [x, y, z] = ann.last("round")!.at;
for (let i = 0; i < 20; i++) { x += 0.13; ann.post({ t: "m", x, y, z, s: 1.4, w: 0 }); await sleep(100); }
check("walking is accepted", !ann.last("put"));
ann.post({ t: "m", x: x + 200, y, z, s: 5, w: 0 });
await sleep(200);
check("teleporting is refused", Boolean(ann.last("put")));
const strangers = [...ann.got, ...bob.got].filter((m) => m.t === "s").flatMap((m: any) => m.seen).filter((s: any) => !(s[6] & FLAG.known));
check(`${strangers.length} glimpses of strangers, none with a name`, strangers.every((s: any) => s.length === 7));
const left = ann.last("s")!.left;
await sleep(2000);
const gone = left - ann.last("s")!.left;
check(`the clock runs in real time (${gone.toFixed(1)} s in 2 s)`, (gone > 1.7 && gone < 2.4) || Boolean(ann.last("party")));
const rate = ann.got.filter((m) => m.t === "s").length / ((Date.now() - t0) / 1000);
console.log(`     ${rate.toFixed(1)} updates per second, ${(ann.bytes / ((Date.now() - t0) / 1000) / 1024).toFixed(1)} kB/s`);
ann.ws.close();
await sleep(400);
const back = await new Player(ann.key, "Ann", "rascal", room).connect();
check("a lost connection returns to the same place", Math.hypot(back.last("round")!.at[0] - x, back.last("round")!.at[1] - y) < 2);
const other = await new Player(ann.key, "Ann", "rascal", room).connect();
await sleep(300);
check("a second window replaces the first", back.closed && !other.closed);
const bad = await fetch(`${base}/api/play?room=../../x`);
check("bad room codes are refused", bad.status === 400);
check("the leaderboard answers", Array.isArray(await (await fetch(`${base}/api/scores`)).json()));
const claim = (key: string, name: string) => fetch(`${base}/api/name?region=${region}`, { method: "POST", body: JSON.stringify({ key, name }) }).then((x) => x.status);
const nick = `N${id.slice(-6)}`;
check("a new nickname is given out, also again to the same player", (await claim(`one-${id}-key`, nick)) === 200 && (await claim(`one-${id}-key`, nick)) === 200);
check("nobody else can have it, in capitals neither", (await claim(`two-${id}-key`, nick)) === 409 && (await claim(`two-${id}-key`, nick.toUpperCase())) === 409);
check("names on the leaderboard are taken as well", (await claim(`two-${id}-key`, "Ann")) === 409);
check("after renaming the old name is free", (await claim(`one-${id}-key`, `${nick}b`)) === 200 && (await claim(`two-${id}-key`, nick)) === 200);
const post = (path: string, body: unknown) => fetch(`${base}/api/${path}?region=${region}`, { method: "POST", body: JSON.stringify(body) }), own = `P${id.slice(-6)}`, first = `first-${id}-key`, second = `second-${id}-key`;
await claim(first, own);
check("a name without a PIN stays closed", (await (await post("name", { key: second, name: own })).text()) === "Taken");
check("only the owner sets a PIN", (await post("pin", { key: second, name: own, pin: "1234" })).status === 409 && (await post("pin", { key: first, name: own, pin: "12" })).status === 400 && (await post("pin", { key: first, name: own, pin: "4821" })).ok);
check("another browser is asked for it", (await (await post("name", { key: second, name: own })).text()) === "Locked");
check("a wrong PIN is refused", (await post("name", { key: second, name: own, pin: "0000" })).status === 403);
const opened = await (await post("name", { key: second, name: own, pin: "4821" })).json();
check("the right PIN gives back the same player", opened.key === first);
const guesses: number[] = [];
for (let i = 0; i < 8; i++) guesses.push((await post("name", { key: second, name: own, pin: `000${i}` })).status);
check(`guessing is stopped: ${guesses}`, guesses.slice(0, 6).every((g) => g === 403) && guesses.slice(6).every((g) => g === 429));
const solo = (r: unknown, area = region) => fetch(`${base}/api/solo?region=${area}`, { method: "POST", body: JSON.stringify(r) }).then((x) => x.status);
const round = { id: `round-${id}-1`, key: `solo-${id}-key`, name: "Solo Test", money: 120 };
check("impossible solo scores are refused", (await solo({ ...round, money: 9e6 })) === 400 && (await solo({ ...round, money: -5 })) === 400 && (await solo({ ...round, name: "<>" })) === 400 && (await solo(null)) === 400);
check("solo rounds of an unknown region are refused", (await solo(round, "nowhere")) === 400);
{
  const me = async () => (await (await fetch(`${base}/api/scores?region=${region}`, { headers: { "x-player": round.key } })).json()).filter((s: any) => s.me);
  check("a solo round is taken, also when it is sent twice", (await solo({ ...round, money: 0 })) === 200 && (await solo({ ...round, money: 0 })) === 200);
  let mine = await me();
  check(`on the leaderboard without money: ${JSON.stringify(mine)}`, mine.length === 1 && mine[0].games === 1 && mine[0].money === 0);
  await solo({ ...round, money: 60 }); await solo(round); await solo({ ...round, money: 60 });
  mine = await me();
  check(`more money, same game: ${JSON.stringify(mine)}`, mine[0].games === 1 && mine[0].money === 120);
  await solo({ ...round, id: `round-${id}-2`, name: "Solo Two", money: 10 });
  mine = await me();
  check(`rounds add up under the latest name: ${JSON.stringify(mine)}`, mine.length === 1 && mine[0].games === 2 && mine[0].money === 130 && mine[0].name === "Solo Two");
  const more: number[] = [];
  for (let i = 3; i < 8; i++) more.push(await solo({ ...round, id: `round-${id}-${i}`, money: 5000 }));
  check(`too much money in an hour is held back: ${more}`, more.join() === "200,200,200,429,429");
  const all = await (await fetch(`${base}/api/scores?region=${region}`)).json();
  check("online players are there from the start", all.some((s: any) => s.name === "Ann") && all.some((s: any) => s.name === "Bob"));
  check("highest total first", all.every((s: any, i: number) => !i || all[i - 1].money >= s.money));
}
for (const p of [other, bob]) { p.post({ t: "bye" }); p.ws.close(); }
await sleep(300);
process.exit();
