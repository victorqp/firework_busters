/**
 * Starts the whole game in a simulated browser without graphics and plays through both roles.
 * Usage: node --experimental-transform-types tools/smoke.ts [rascal|patrol] [touch]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { JSDOM } from "jsdom";

const NodeEvent = globalThis.Event, NodeSocket = [globalThis.WebSocket, globalThis.MessageEvent, globalThis.CloseEvent]; // loads them before anything is replaced
const role = process.argv[2] ?? "rascal", touch = process.argv[3] === "touch", server = process.argv[3]?.startsWith("http") ? process.argv[3] : "";
// The real three.js, except for the part that needs a graphics card.
registerHooks({
  resolve(spec, ctx, next) { return spec === "three" && !ctx.parentURL?.includes("fake-three") ? { url: "fake-three:x", shortCircuit: true } : next(spec, ctx); },
  load(url, ctx, next) {
    if (url !== "fake-three:x") return next(url, ctx);
    return { format: "module", shortCircuit: true, source: `export * from ${JSON.stringify(new URL("../node_modules/three/build/three.module.js", import.meta.url).href)};
      export class WebGLRenderer { constructor(o) { this.domElement = o.canvas; this.shadowMap = {}; } setPixelRatio() {} setSize() {} setViewport() {} setScissor() {} setScissorTest() {} setAnimationLoop(f) { globalThis.loop = f; } render(s, c) { globalThis.frames = (globalThis.frames ?? 0) + 1; } }
      export class CubeCamera { position = { copy() {} }; isObject3D = true; parent = null; constructor() { return Object.assign(new (class {})(), { position: { copy() {} }, update() {} }); } }` };
  },
});
(globalThis as any).__TEST_TOOLS__ = !process.env.RELEASE && !process.env.TESTER; // needed to move the player about
const { CONFIG } = await import("../template/game/shared/config.ts"); // only now, because it looks at the line above
const errors: string[] = [], dom = new JSDOM(readFileSync("template/game/client/index.html", "utf8").replace(/<script.*<\/script>/, ""), { url: `${server || "http://localhost"}/${process.env.TESTER ? "?tester=1" : process.env.REGION ? `?region=${process.env.REGION}` : process.env.INVITED ? "?room=abcd23" : ""}`, pretendToBeVisual: true });
const w = dom.window as any, G = globalThis as any;
// The rules that decide what lies on top; without them the wrong page would close.
{ const sheet = dom.window.document.createElement("style"); sheet.textContent = readFileSync("template/game/client/style.css", "utf8").split("\n").filter((l) => /^[#.][\w#., -]+ \{[^}]*z-index/.test(l)).join("\n"); dom.window.document.head.append(sheet); }
const ctx = new Proxy({}, { get: (_, k) => (String(k).endsWith("Gradient") ? () => ({ addColorStop() {} }) : k === "getImageData" ? (x: number, y: number, a: number, b: number) => ({ data: new Uint8ClampedArray(a * b * 4).fill(255) }) : () => {}), set: () => true });
w.HTMLCanvasElement.prototype.getContext = () => ctx;
w.Element.prototype.setPointerCapture = () => {};
w.Element.prototype.hasPointerCapture = () => true;
w.matchMedia = (q: string) => ({ matches: q.includes("coarse") && touch, addEventListener() {} });
const world = readFileSync(`data/regions/${process.env.REGION ?? "meerhoven"}/world.json.gz`);
for (const k of ["window", "document", "localStorage", "sessionStorage", "history", "location", "Event", "HTMLElement", "Element", "getComputedStyle", "FormData", "MutationObserver", "innerWidth", "innerHeight", "matchMedia"]) Object.defineProperty(G, k, { value: k === "window" ? w : typeof w[k] === "function" && !w[k].prototype ? w[k].bind(w) : w[k], configurable: true, writable: true });
for (const k of ["addEventListener", "removeEventListener", "dispatchEvent"]) G[k] = w[k].bind(w);
Object.defineProperty(G, "navigator", { value: { vibrate() {} }, configurable: true });
G.devicePixelRatio = 2;
if (server) {
  // Node's own sockets need Node's own events, while the page needs those of the simulated window.
  const Page = w.Event;
  G.Event = NodeEvent;
  G.WebSocket = NodeSocket[0];
  const send = w.EventTarget.prototype.dispatchEvent;
  w.EventTarget.prototype.dispatchEvent = function (e: any) { return send.call(this, e instanceof Page ? e : new Page(e.type)); };
}
G.requestAnimationFrame = () => 0;
G.Path2D = class { moveTo() {} lineTo() {} closePath() {} };
const real = globalThis.fetch;
const posted: any[] = [];
G.fetch = async (u: string, o?: any) => server ? real(new URL(u, server), o) : (String(u).includes("/api/solo") ? (posted.push([u, JSON.parse(o.body)]), Response.json({ ok: true })) : String(u).includes("/api/") ? new Response("[]", { status: 404 }) : String(u).includes("world.json") ? new Response(world) : new Response(JSON.stringify({ response: { docs: [] } })));
process.on("uncaughtException", (e) => { errors.push(e.stack ?? String(e)); });
let finished = false;
process.on("exit", () => { if (!finished) { console.log("FAIL the test stopped early\n" + errors.join("\n")); process.exitCode = 1; } });
process.on("unhandledRejection", (e: any) => { errors.push(e?.stack ?? String(e)); });
w.addEventListener("error", (e: any) => { errors.push(e.error?.stack ?? e.message); });

// An unfinished game from before must not get in the way of an invitation.
if (process.env.INVITED) w.localStorage.setItem("firework-busters.session", JSON.stringify({ region: "meerhoven", mode: "night", x: 0, y: 0, z: 0, yaw: 0, pitch: 0, game: null, room: "oldold", role: "patrol", waypoint: null, saved: Date.now() }));

if (process.env.TESTER) w.localStorage.setItem("firework-busters.session", JSON.stringify({ region: "meerhoven", mode: "night", x: 0, y: 0, z: 0, yaw: 0, pitch: 0, game: null, room: "oldold", role: "patrol", waypoint: null, saved: Date.now() }));
if (process.env.RESUME) w.localStorage.setItem("firework-busters.session", readFileSync(process.env.RESUME, "utf8"));

// Keep a hold on the round, to be able to move the player about.
const { Sim } = await import("../template/game/shared/sim.ts");
let sim: any;
const tick = Sim.prototype.tick;
Sim.prototype.tick = function (dt: number) { sim = this; return tick.call(this, dt); };
await import("../template/game/client/main.ts");
for (let i = 0; i < 100 && !G.loop && !errors.length; i++) await new Promise((r) => setTimeout(r, 100));

if (process.env.TESTER) {
  // The address for looking at the map, in a build as it goes online: dive anywhere, and nothing may be kept.
  const q = (id: string) => w.document.getElementById(id), say = (what: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} tester: ${what}`); if (!ok) process.exitCode = 1; };
  let now = performance.now();
  const wait = async (s: number) => { for (let i = 0; i < s * 20; i++) { G.loop(now += 50); if (i % 10 === 0) await new Promise((r) => setTimeout(r, 0)); } };
  const kept = w.localStorage.getItem("firework-busters.session");
  say("no nickname, no team, no others", q("nickname").closest(".field").hidden && q("roles").hidden && q("online").hidden && q("friends").hidden);
  q("card").requestSubmit(q("go"));
  await new Promise((r) => setTimeout(r, 1500));
  q("place-random").click();
  await new Promise((r) => setTimeout(r, 2500));
  await wait(3);
  say("one walks about without any round", q("start").hidden && !q("hud").hidden && !sim && w.document.body.classList.contains("visiting"));
  // Towards the middle of the map: it starts anywhere, and beyond the edge there is nowhere to land.
  for (const far of [500, 140]) {
    const from = G.where(), long = Math.hypot(from.x, from.y) || 1, x = from.x - (from.x / long) * far, y = from.y - (from.y / long) * far;
    G.dive({ x, y }); await wait(6);
    const at = G.where(); say(`dived ${Math.round(Math.hypot(at.x - from.x, at.y - from.y))} m`, Math.hypot(at.x - x, at.y - y) < 120);
  }
  q("tester-board").click(); await new Promise((r) => setTimeout(r, 50));
  say("the leaderboard opens at any time", !q("tester-board").hidden && !q("board").hidden);
  w.document.querySelector("#board [data-close]").click();
  const alarms: string[] = []; for (let k = 0; k < 40; k++) { await wait(2); if (q("headline").classList.contains("on")) alarms.push(q("headline").textContent); }
  say(`no alarms, dealers or money in eighty seconds ${alarms}`, !alarms.length && q("goal").hidden && !q("task").textContent);
  w.dispatchEvent(new w.Event("pagehide"));
  say("nothing is sent", posted.length === 0);
  const stored = Object.fromEntries(Array.from({ length: w.localStorage.length }, (_, i) => [w.localStorage.key(i), w.localStorage.getItem(w.localStorage.key(i))]));
  say(`no scores kept in this browser: ${Object.keys(stored)}`, Object.values(stored).every((v: any) => !/"money":\s*[1-9]/.test(v)));
  say("a real game that was going on is left alone", kept !== null && stored["firework-busters.session"] === kept);
  for (const e of errors) say(e, false);
  finished = true;
  process.exit();
}

if (server) {
  // Online: the clock of the server rules, so everything takes real time.
  const wait = (s: number) => new Promise<void>((done) => { const end = performance.now() + s * 1000, step = () => { G.loop(performance.now()); if (performance.now() < end) setTimeout(step, 30); else done(); }; step(); });
  const q = (id: string) => w.document.getElementById(id), say = (what: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) process.exitCode = 1; };
  await wait(5);
  q("nickname").value = `T${Date.now().toString(36)}`;
  w.document.querySelector(`input[name=role][value=${role}]`).checked = true;
  const friends = process.argv[4] === "friends";
  q("card").requestSubmit(friends ? q("friends") : q("go"));
  await wait(1);
  q("place-random").click();
  if (friends) {
    await wait(3);
    say(`waiting room: ${q("lobby-people").textContent} | ${q("lobby-note").textContent}`, !q("lobby").hidden && q("place").hidden && q("hud").hidden && !q("lobby-start").hidden && q("lobby-people").children.length === 1);
    const kept = JSON.parse(w.localStorage.getItem("firework-busters.lobby")), pal = new NodeSocket[0](`${server.replace("http", "ws")}/api/play?region=meerhoven&room=${kept.room}`) as any;
    pal.onopen = () => pal.send(JSON.stringify({ t: "hi", key: `pal-${Date.now()}-key`, name: "Pal", role: "patrol", wish: null, lobby: true }));
    await wait(1.5);
    say(`a friend shows up: ${q("lobby-people").textContent}`, q("lobby-people").children.length === 2);
    q("lobby-start").click();
  }
  await wait(4);
  say(`in the online game, notice "${q("notice").textContent}"`, q("start").hidden && !q("hud").hidden);
  say(`money ${q("money").textContent}, clock ${q("clock").textContent}, task: ${q("task").textContent}`, q("money").textContent === `€${CONFIG.startMoney}` && /^(9|10):/.test(q("clock").textContent));
  const before = q("clock").textContent;
  w.dispatchEvent(new w.KeyboardEvent("keydown", { code: "KeyW" }));
  await wait(3);
  w.dispatchEvent(new w.KeyboardEvent("keyup", { code: "KeyW" }));
  say(`the clock moves (${before} to ${q("clock").textContent})`, before !== q("clock").textContent);
  q("purse").click();
  say(`standings: ${q("company").textContent}`, q("live-players").children.length === (friends ? 2 : 1));
  w.document.querySelector("#live [data-close]").click();
  const saved = JSON.parse(w.localStorage.getItem("firework-busters.session"));
  say(`can come back to room ${saved.room}`, Boolean(saved.room) && saved.game === null);
  q("ranking").click(); await wait(0.6);
  say(`leaderboard: ${q("scores-note").textContent}`, q("scores-note").textContent.startsWith("Everybody"));
  say("no errors", errors.length === 0);
  if (errors.length) console.log([...new Set(errors)].slice(0, 3).join("\n---\n"));
  finished = true;
  process.exit();
}
if (process.env.RESUME) {
  await new Promise((r) => setTimeout(r, 400));
  const el = (id: string) => w.document.getElementById(id); let t = 1000; for (let i = 0; i < 40; i++) { t += 50; G.loop(t); }
  const ok = el("start").hidden && !el("hud").hidden && /^[0-9]:/.test(el("clock").textContent) && !errors.length;
  console.log(`${ok ? "ok  " : "FAIL"} an interrupted round goes on: clock ${el("clock").textContent}, ${el("task").textContent}`); finished = true; process.exit(ok ? 0 : 1);
}
if (process.env.INVITED) {
  await new Promise((r) => setTimeout(r, 300));
  const text = w.document.getElementById("go").textContent, ok = text.includes("Join your friends") && w.document.getElementById("go").value === "online" && w.document.getElementById("online").value === "solo" && !w.document.getElementById("start").hidden;
  console.log(`${ok ? "ok  " : "FAIL"} an invitation goes before an old game: ${text}`);
  finished = true;
  process.exit(ok ? 0 : 1);
}
let now = 1000;
const run = (seconds: number, each?: () => void) => { for (let t = 0; t < seconds; t += 0.05) { now += 50; each?.(); G.loop(now); } };
const $ = (id: string) => w.document.getElementById(id), key = (type: string, code: string) => w.dispatchEvent(new w.KeyboardEvent(type, { code, key: code, bubbles: true }));
const check = (what: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) process.exitCode = 1; };
run(6);
check("opening reaches the menu", $("start").classList.contains("menu"));
$("card").requestSubmit(w.document.querySelector("#card button[value=solo]"));
check("a nickname is required", !$("start").hidden);
$("nickname").value = "Tester";
w.document.querySelector(`input[name=role][value=${role}]`).checked = true;
$("card").requestSubmit(w.document.querySelector("#card button[value=solo]"));
await new Promise((r) => setTimeout(r, 60)); // the nickname is looked up first
check("then the page to choose a place", !$("place").hidden && $("hud").hidden && $("place-go").disabled);
// Second thoughts: back to the start screen, look around there, choose the other team and come back.
$("place-back").click(); await new Promise((r) => setTimeout(r, 30));
check("back on the start screen with the nickname still there", $("place").hidden && !$("start").hidden && $("nickname").value === "Tester" && !$("card").classList.contains("busy"));
for (const [open, sheet] of [["#help", "guide"], ["[data-open=about]", "about"], ["[data-open=credits]", "credits"]]) {
  w.document.querySelector(open).click(); const was = !$(sheet).hidden;
  w.document.querySelector(`#${sheet} [data-close]`).click();
  check(`${sheet} opens and closes`, was && $(sheet).hidden);
}
w.document.querySelector(`input[name=role][value=${role === "rascal" ? "patrol" : "rascal"}]`).checked = true;
w.document.querySelector(`input[name=role][value=${role}]`).checked = true;
$("card").requestSubmit(w.document.querySelector("#card button[value=solo]"));
await new Promise((r) => setTimeout(r, 60));
check("and on to the map again", !$("place").hidden);
const chart = $("place").querySelector("canvas"), touch2 = (x: number, y: number) => { for (const t of ["pointerdown", "pointerup"]) chart.dispatchEvent(new w.MouseEvent(t, { bubbles: true, clientX: x, clientY: y })); };
touch2(2, 2); check(`outside the area: ${$("place-note").textContent}`, $("place-go").disabled);
for (let i = 1; i < 60 && $("place-go").disabled; i++) touch2(w.innerWidth * (0.3 + (i % 8) * 0.05), w.innerHeight * (0.2 + Math.floor(i / 8) * 0.08));
check(`a tap inside it: ${$("place-note").textContent}`, !$("place-go").disabled);
check("the map stays until the game is ready", ($("place-go").click(), !$("place").hidden)); await new Promise((r) => setTimeout(r, 500));
check("the game starts", $("start").hidden && !$("hud").hidden);
run(1);
check("ten players", sim.state.actors.length === 10 && sim.actor("me").role === role);
check(`task: ${$("task").textContent}`, $("task").textContent.length > 5);
const me = sim.actor("me"), start = { ...me.pos };
key("keydown", "KeyW"); run(2); key("keyup", "KeyW");
check("walking moves the player", Math.hypot(me.pos.x - start.x, me.pos.y - start.y) > 0.5);
// The client owns the player's position, so teleport by diving there from the map.
const go = (x: number, y: number) => { const s = JSON.parse(JSON.stringify(sim.state)); G.teleport(x, y); run(0.2); return s; };
check("the part with buying, lighting and catching is played as well", Boolean(G.teleport) || Boolean(process.env.RELEASE));
if (G.teleport) {
  for (const a of sim.state.actors) if (a.brain) { a.brain.think = 1e9; a.brain.path = []; a.pos = { x: 5000, y: 5000 }; }
  if (role === "rascal") {
    const tapMap = (x: number, y: number) => { key("keydown", "KeyM"); run(0.2); for (const t of ["pointerdown", "pointerup"]) $("bigmap").querySelector("canvas").dispatchEvent(new w.MouseEvent(t, { bubbles: true, clientX: x, clientY: y })); key("keydown", "KeyM"); run(0.2); };
    check(`first the arrow points to a dealer: ${$("goal").textContent}`, $("goal").textContent.includes("Dealer"));
    tapMap(5, 5);
    check(`a tap on the map does not change that: ${$("goal").textContent}`, $("goal").textContent.includes("Dealer"));
    go(sim.state.pickups[0].x, sim.state.pickups[0].y);
    run(0.5);
    check("the dealer offers to sell", !$("act").hidden && $("act").textContent.includes("Buy"));
    // A tap as phones send it: the click at the end can land on the sheet that has just appeared.
    const touchAt = (el: any, type: string) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, cancelable: true }));
    touchAt($("act"), "pointerdown"); touchAt($("act"), "pointerup"); touchAt($("act"), "click"); touchAt($("shop"), "click");
    check("the shop opens with a short tap and stays open", !$("shop").hidden);
    touchAt($("shop"), "pointerdown"); touchAt($("shop"), "click");
    check("a tap beside it closes it", $("shop").hidden);
    key("keydown", "KeyE"); key("keyup", "KeyE");
    check("the shop opens with the keyboard", !$("shop").hidden);
    $("shop").querySelector("[data-kind=small]").click();
    check("fireworks bought", me.carrying === "small" && me.money === CONFIG.startMoney - CONFIG.fireworks.small.price);
    run(0.3);
    check(`then to a launch spot: ${$("goal").textContent}`, $("goal").textContent.includes("Launch spot"));
    go(me.spots[0].x, me.spots[0].y);
    run(0.5);
    key("keydown", "KeyE"); run(9); key("keyup", "KeyE");
    check("fireworks launched", me.launches === 1 && Boolean(me.pending));
    check("the celebration fills the screen", $("hud").classList.contains("cinema"));
    run(8);
    go(me.pos.x + 120, me.pos.y);
    run(1);
    check(`reward paid out: €${me.money}`, me.money === CONFIG.startMoney - CONFIG.fireworks.small.price + CONFIG.fireworks.small.reward && me.earned === CONFIG.fireworks.small.reward);
    await new Promise((r) => setTimeout(r, 100));
    // Caught with new fireworks: that has to be told in so many words, also right after another message.
    me.carrying = "medium";
    const cop = sim.state.actors.find((a: any) => a.role === "patrol");
    // Somebody after the player, all the way round them: the sign says so when it is behind their back.
    const told: string[] = [];
    for (let i = 0; i < 12; i++) { cop.pos = { x: me.pos.x + Math.cos(i / 1.91) * 15, y: me.pos.y + Math.sin(i / 1.91) * 15 }; me.tracks = [cop.id]; cop.tracks = [me.id]; run(0.05); told.push([...w.document.querySelectorAll("#tags .far")].map((t: any) => t.textContent).join()); }
    check(`a hunter behind one's back: ${told.find((t) => t.includes("behind"))}`, told.some((t) => t.includes("behind you")) && told.some((t) => t && !t.includes("behind")));
    me.tracks = []; cop.tracks = []; me.carrying = "medium"; me.penalty = 0; me.warnings = 0;
    cop.pos = { x: me.pos.x + 0.5, y: me.pos.y }; cop.z = me.z; sim.catch(cop.id); run(0.4);
    check(`told about being caught: ${$("headline").textContent}`, me.warnings === 1 && $("headline").textContent.includes("You were caught!") && $("headline").textContent.includes("took your fireworks") && $("headline").className === "on bad");
  } else {
    const r = sim.state.actors.find((a: any) => a.role === "rascal");
    // Worst case: this one happens to be in an underpass. Bringing somebody here means the height as well.
    r.z = -4;
    r.pos = { x: me.pos.x + 0.6, y: me.pos.y }; r.z = me.z; run(0.4);
    check("and the name is grey", Boolean([...w.document.querySelectorAll("#tags .foe.idle")].find((t: any) => t.textContent.includes(r.name))));
    check(`without fireworks there is nothing to press: ${$("task").textContent}`, $("act").hidden && $("task").textContent.includes("no fireworks yet"));
    { const had = me.money; sim.catch("me"); run(0.1); check("and a try costs nothing", me.money === had); }
    r.carrying = "large";
    r.pos = { x: me.pos.x + 0.6, y: me.pos.y }; r.z = me.z;
    run(0.4);
    check("with fireworks it is red", Boolean([...w.document.querySelectorAll("#tags .foe.loaded:not(.idle)")].find((t: any) => t.textContent.includes(r.name))));
    check("the name tag appears", [...w.document.querySelectorAll("#tags .foe")].some((t: any) => t.textContent.includes(r.name)));
    check(`told what to do: ${$("task").textContent}`, $("task").textContent.includes(r.name));
    // Pressed while the rascal is still three metres away, who then comes within reach.
    r.pos = { x: me.pos.x + 3, y: me.pos.y }; r.z = me.z; run(0.2);
    key("keydown", "KeyE"); key("keyup", "KeyE"); run(0.2);
    check("a press just too early is remembered", me.catches === 0 && $("act").classList.contains("armed"));
    r.pos = { x: me.pos.x + 1.9, y: me.pos.y }; r.z = me.z; run(0.3);
    check(`caught: ${$("trophy").textContent.trim()}`, me.catches === 1 && $("trophy").textContent.includes("Thank you for protecting"));
  }
}
if (role === "patrol" && G.teleport) {
  // Somebody else lights fireworks 150 m away: the patrol has to hear what that means for them.
  const r = sim.state.actors.find((a: any) => a.role === "rascal");
  Object.assign(r, { carrying: "small", grace: 0, spots: [{ ...sim.state.pickups[0] }], pos: { ...sim.state.pickups[0] }, z: 0, igniting: 7.9, hold: true, speed: 0 });
  G.teleport(sim.state.pickups[0].x + 150, sim.state.pickups[0].y);
  run(0.3); check("the celebration comes first", $("hud").classList.contains("cinema"));
  run(6);
  check(`then, on the left, the order: ${$("hint").textContent}`, $("hint").textContent.includes("catch whoever is running") && $("hint").classList.contains("on"));
  check(`task: ${$("task").textContent} | ${$("goal").textContent}`, $("task").textContent.startsWith("Go to") && !$("goal").hidden);
}
// A phone drops the page now and then: what is stored has to be enough to go on.
w.dispatchEvent(new w.Event("pagehide"));
const stored = JSON.parse(w.localStorage.getItem("firework-busters.session"));
if (process.env.STORE) writeFileSync(process.env.STORE, JSON.stringify(stored));
check("the round is stored for later", stored?.game?.actors.length === 10 && stored.role === role && Math.abs(stored.game.left - sim.state.left) < 2);
$("purse").click(); run(0.1);
check(`standings open, purse shows ${$("money").textContent}`, !$("live").hidden && $("live-players").children.length === 1 && $("money").textContent === `€${me.money}`);
w.document.querySelector("#live [data-close]").click();
$("pause").click();
check("the menu opens and stops the clock", !$("menu").hidden && (() => { const l = sim.state.left; run(1); return sim.state.left === l; })());
for (const [button, sheet] of [["rules", "guide"], ["ranking", "board"]]) { $(button).click(); check(`${sheet} opens over the menu`, !$(sheet).hidden); w.document.querySelector(`#${sheet} [data-close]`).click(); check(`${sheet} closes, the menu is still there`, $(sheet).hidden && !$("menu").hidden); }
for (const [group, value] of [["sound", "off"], ["sound", "on"], ["music", "off"], ["music", "on"], ["quality", "low"], ["quality", "medium"]]) w.document.querySelector(`#${group} [data-v=${value}]`).click();
check("day and night are only in the menu of the game, not on the start screen", w.document.querySelector("#menu #light [aria-pressed=true]")?.dataset.v === "night" && !w.document.querySelector("#start [data-v=day]"));
check("settings are remembered", JSON.parse(w.localStorage.getItem("firework-busters.settings")).quality === "medium");
$("invite").click(); run(0.2);
$("leave").click(); check("leaving asks first", !$("confirm").hidden); w.document.querySelector("#confirm [data-close]").click(); check("one can stay", $("confirm").hidden);
w.dispatchEvent(new w.PopStateEvent("popstate")); check("the back button of the phone closes the menu", $("menu").hidden && !$("hud").hidden);
$("pause").click();
$("ranking").click(); check("leaderboard opens", !$("board").hidden);
w.document.querySelector("#board [data-close]").click(); $("resume").click();
check("back in the game", $("menu").hidden);
key("keydown", "KeyM"); run(0.3); check("the map opens", !$("bigmap").hidden); key("keydown", "KeyM");
sim.state.left = 0.1; run(0.5);
check(`results: ${$("verdict").textContent} ${$("totals").textContent}`, !$("results").hidden && $("players").children.length === 1);
check("the game counts on the leaderboard", JSON.parse(w.localStorage.getItem("firework-busters.scores"))[0].games === 1);
await new Promise((r) => setTimeout(r, 50));
const sent = posted.map((p) => p[1]);
check(`on the public leaderboard from the start, then with every reward: ${sent.map((r) => r.money)}`, sent.length >= 1 && new Set(sent.map((r) => r.id)).size === 1 && sent.at(-1).name === "Tester" && sent.at(-1).money === me.earned && posted[0][0].includes("region="));
check("nothing is left to send", w.localStorage.getItem("firework-busters.unsent") === "[]");
check(`no errors in ${G.frames} frames`, errors.length === 0);
if (errors.length) console.log([...new Set(errors)].slice(0, 3).join("\n---\n"));
finished = true;
  process.exit();
