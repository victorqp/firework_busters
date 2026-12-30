/** Two players on a running server. Usage: tools/online.ts http://127.0.0.1:5173 */
import { FLAG, type ToClient, type ToServer } from "../template/game/shared/protocol.ts";

const base = process.argv[2] ?? "http://127.0.0.1:5173";
const check = (what: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) process.exitCode = 1; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Player {
  got: ToClient[] = []; bytes = 0; ws!: WebSocket; closed = false;
  constructor(readonly key: string, readonly name: string, readonly role: "patrol" | "rascal", readonly room: string) {}
  async connect() {
    this.ws = new WebSocket(`${base.replace("http", "ws")}/api/play?region=meerhoven&room=${this.room}`);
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
const { room } = await (await fetch(`${base}/api/find?region=meerhoven`)).json(), id = Date.now().toString(36);
const again = (await (await fetch(`${base}/api/find?region=meerhoven`)).json()).room;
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
check(`${strangers.length} glimpses of strangers, none with a name or team`, strangers.every((s: any) => s.length === 7 && !(s[6] & FLAG.patrol)));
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
for (const p of [other, bob]) { p.post({ t: "bye" }); p.ws.close(); }
await sleep(300);
process.exit();
