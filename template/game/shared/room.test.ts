import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import { FLAG, type ToClient } from "./protocol.ts";
import { Room, type Wire } from "./room.ts";
import { gameMap, Sim } from "./sim.ts";
import type { Pt } from "./places.ts";

// A town of streets 40 m apart, with one long wall in the middle.
const lines: Pt[][] = [];
for (let i = -10; i <= 10; i++) { lines.push(Array.from({ length: 21 }, (_, k) => [i * 40, (k - 10) * 40] as Pt)); lines.push(Array.from({ length: 21 }, (_, k) => [(k - 10) * 40, i * 40] as Pt)); }
const map = gameMap(lines.map((line) => ({ kind: "foot", line })), [[20, -400, 20, 400]], []);
const wire = () => { const got: ToClient[] = [], w: Wire & { got: ToClient[]; closed: boolean } = { got, closed: false, send: (m) => { got.push(JSON.parse(JSON.stringify(m))); }, close() { this.closed = true; } }; return w; };
const last = <T extends ToClient["t"]>(w: { got: ToClient[] }, t: T) => w.got.filter((m) => m.t === t).at(-1) as Extract<ToClient, { t: T }>;
const setup = () => { const done: any[] = [], room = new Room("TEST", map, [{ x: 0, y: 0 }], (r) => done.push(...r)); return { room, done, sim: () => (room as any).sim }; };
const hi = (key: string, name: string, role: "patrol" | "rascal") => ({ t: "hi" as const, key, name, role, wish: null });
const run = (room: Room, seconds: number) => { for (let i = 0; i < seconds * 20; i++) room.tick(); };
const calm = (sim: any) => { for (const a of sim.state.actors) if (a.brain) { a.brain.think = 1e9; a.brain.path = []; a.brain.goal = "idle"; a.pos = { x: 390, y: 390 }; } };

test("humans take the place of bots and teams stay equal", () => {
  const { room, sim } = setup();
  for (let i = 0; i < 7; i++) assert.ok(room.join(wire(), hi(`player-key-${i}`, "Anna", "patrol")));
  const count = (role: string) => sim().state.actors.filter((a: any) => a.role === role).length;
  assert.deepEqual([count("patrol"), count("rascal")], [7, 7]);
  assert.equal(new Set(sim().state.actors.map((a: any) => a.name.toLowerCase())).size, 14, "names are unique");
});

test("opponents behind a wall are not sent, and strangers have no name", () => {
  const { room, sim } = setup(), w = wire();
  room.join(w, hi("patrol-key", "Pat", "patrol"));
  room.join(wire(), hi("rascal-key", "Ras", "rascal"));
  const s = sim();
  calm(s);
  const me = s.state.actors.find((a: any) => a.name === "Pat"), foe = s.state.actors.find((a: any) => a.name === "Ras");
  me.pos = { x: 0, y: 0 }; me.yaw = Math.PI / 2; // looks to the west, where the other will be
  foe.pos = { x: 40, y: 0 }; // other side of the wall
  run(room, 0.2);
  assert.equal(last(w, "s").seen.length, 0);
  foe.pos = { x: -30, y: 0 }; foe.speed = 1.4; // in view, but walking like anybody else
  run(room, 0.2);
  let row = last(w, "s").seen[0];
  assert.equal(row[7], undefined);
  assert.equal(row[6] & (FLAG.known | FLAG.patrol), 0);
  foe.speed = 5; // running gives them away
  run(room, 0.2);
  row = last(w, "s").seen[0];
  assert.equal(row[7], "Ras");
  assert.ok(!JSON.stringify(w.got.filter((m) => m.t === "places")).includes('"spots":[{'), "the patrol never learns the launch spots");
});

test("teleporting is refused, normal running is not", () => {
  const { room, sim } = setup(), w = wire(), key = "rascal-key";
  room.join(w, hi(key, "Ras", "rascal"));
  const a = sim().state.actors.find((x: any) => x.name === "Ras"), from = { ...a.pos };
  room.message(key, { t: "m", x: from.x + 100, y: from.y, z: 0, s: 5, w: 0 });
  assert.deepEqual(a.pos, from);
  assert.ok(last(w, "put"));
  w.got.length = 0;
  for (let i = 1; i <= 60; i++) { room.tick(); room.tick(); room.message(key, { t: "m", x: from.x + i * 0.55, y: from.y, z: 0, s: 5.5, w: 0 }); }
  assert.ok(Math.abs(a.pos.x - from.x - 33) < 0.01);
  assert.equal(last(w, "put"), undefined);
});

test("a dropped player keeps the place for a while, then a bot takes over", () => {
  const { room, sim } = setup(), w = wire(), key = "rascal-key";
  room.join(w, hi(key, "Ras", "rascal"));
  room.join(wire(), hi("other-key", "Oth", "patrol"));
  sim().state.actors.find((x: any) => x.name === "Ras").money = 123;
  room.drop(key, w);
  run(room, 10);
  const again = wire();
  room.join(again, hi(key, "Ras", "rascal"));
  run(room, 0.2);
  assert.equal(last(again, "s").me.money, 123);
  room.drop(key, again);
  run(room, 50);
  assert.ok(!sim().state.actors.some((x: any) => x.name === "Ras"));
  for (const role of ["patrol", "rascal"]) { const n = sim().state.actors.filter((x: any) => x.role === role).length; assert.ok(n >= 5 && n <= 5 + CONFIG.company.most, `${n} ${role}`); }
});

test("a celebration freezes the round for everybody, results are reported and a new round starts", () => {
  const { room, sim, done } = setup(), w = wire(), key = "rascal-key";
  room.join(w, hi(key, "Ras", "rascal"));
  calm(sim());
  const a = sim().state.actors.find((x: any) => x.name === "Ras");
  a.carrying = "small"; a.spots = [{ ...a.pos }];
  room.message(key, { t: "hold", on: true });
  run(room, 8.2);
  assert.equal(last(w, "party").view, "full");
  const left = sim().state.left;
  run(room, 2);
  assert.equal(sim().state.left, left);
  run(room, 4);
  assert.ok(sim().state.left < left);
  sim().state.left = 0.1;
  run(room, 1);
  assert.ok(last(w, "over").rows.some((r) => r.me && r.name === "Ras"));
  assert.deepEqual(done.map((r) => [r.name, r.money]), [["Ras", 0]], "on the leaderboard from the start");
  w.got.length = 0;
  run(room, 26);
  assert.equal(done.length, 1, "the next round does not count before the player moves");
  const [x, y, z] = last(w, "round").at;
  room.message(key, { t: "m", x: x + 0.3, y, z, s: 1, w: 0 });
  assert.equal(done.length, 2);
  assert.notEqual(done[0].id, done[1].id);
  assert.equal(last(w, "round").role, "rascal");
  assert.ok(sim().state.left > CONFIG.roundSeconds - 5);
});

test("nonsense from a client does no harm", () => {
  const { room } = setup(), w = wire(), key = "rascal-key";
  assert.equal(room.join(wire(), { t: "hi", key: "x", name: "<b>", role: "boss" } as any), null);
  room.join(w, hi(key, "Ras", "rascal"));
  for (const bad of [null, 5, {}, { t: "m" }, { t: "m", x: "1", y: NaN, z: 0, s: 0, w: 0 }, { t: "buy", kind: "constructor" }, { t: "zzz" }]) room.message(key, bad as any);
  run(room, 1);
});

test("dealers, launch spots and players are only placed inside the area", () => {
  // The streets run on 200 m past the area on one side.
  const small = gameMap(lines.map((line) => ({ kind: "foot", line })), [], [], [[[-400, -400], [200, -400], [200, 400], [-400, 400]]]);
  for (let i = 0; i < 40; i++) {
    const sim: any = new Sim(small, { centre: { x: 180, y: 0 }, humans: [] });
    for (let k = 0; k < 10; k++) for (const a of sim.state.actors) if (a.role === "rascal") a.spots.push(sim.newSpot(a.pos, []));
    for (const p of [...sim.state.pickups, ...sim.state.actors.flatMap((a: any) => a.spots), ...sim.state.actors.map((a: any) => a.pos)]) assert.ok(p.x <= 200, `placed at ${p.x}, ${p.y}`);
  }
});

test("winnings are passed on right away, so leaving early keeps them", () => {
  const { room, sim, done } = setup(), w = wire();
  room.join(w, hi("early-leaver", "Eva", "patrol"));
  calm(sim());
  sim().state.actors.find((a: any) => a.name === "Eva").earned = 40;
  run(room, 0.2);
  sim().state.actors.find((a: any) => a.name === "Eva").earned = 80;
  run(room, 0.2);
  room.drop("early-leaver", w, true);
  run(room, 1);
  assert.deepEqual(done.map((r) => r.money), [0, 40, 80]);
  assert.equal(new Set(done.map((r) => r.id)).size, 1, "one round");
});

test("a chase warns only the two in it, and shows them each other out of sight", () => {
  const { room, sim } = setup(), p = wire(), r = wire(), other = wire();
  room.join(p, hi("patrol-key", "Pat", "patrol")); room.join(r, hi("rascal-key", "Ras", "rascal")); room.join(other, hi("bystander-key", "By", "rascal"));
  calm(sim());
  const at = (n: string) => sim().state.actors.find((a: any) => a.name === n);
  at("By").pos = { x: -390, y: -390 };
  at("Pat").pos = { x: 0, y: 0 }; at("Pat").yaw = -Math.PI / 2; at("Ras").pos = { x: 5, y: 0 }; at("Ras").carrying = "small";
  run(room, 0.3);
  const spotted = (w: any) => w.got.filter((m: any) => m.t === "e" && m.e.type === "spotted").map((m: any) => [m.e.by, m.e.id]);
  assert.deepEqual([spotted(p), spotted(r), spotted(other)], [[["me", "Ras"]], [["Pat", "me"]], []]);
  at("Ras").pos = { x: 45, y: 0 }; // behind the wall
  run(room, 0.3);
  assert.equal(last(p, "s").chase?.[0][0], "Ras");
  assert.equal(last(r, "s").chase?.[0][0], "Pat");
  assert.ok(!last(other, "s").chase);
  at("Ras").pos = { x: 100, y: 0 };
  run(room, 0.3);
  assert.ok(!last(p, "s").chase && !last(r, "s").chase, "over at a distance");
});

test("dealers stay a while and then move, launch spots are new for every purchase", () => {
  const { room, sim } = setup(), w = wire();
  room.join(w, hi("rascal-key", "Ras", "rascal"));
  calm(sim());
  const s = sim().state, me = s.actors.find((a: any) => a.name === "Ras"), first = JSON.stringify(s.pickups);
  me.pos = { x: 395, y: -395 };
  run(room, 100);
  assert.equal(JSON.stringify(s.pickups), first);
  run(room, 160);
  assert.notEqual(JSON.stringify(s.pickups), first);
  me.pos = { ...s.pickups[0] }; me.money = 500;
  const before = JSON.stringify(me.spots);
  room.message("rascal-key", { t: "buy", kind: "small" });
  assert.equal(me.carrying, "small");
  assert.notEqual(JSON.stringify(me.spots), before);
  assert.ok(me.spots.some((p: any) => Math.hypot(p.x - me.pos.x, p.y - me.pos.y) < CONFIG.spotAway.to));
});

test("friends gather in a private room until the first of them starts", () => {
  const { room, sim, done } = setup(), a = wire(), b = wire(), c = wire(), lobby = { lobby: true };
  room.join(a, { ...hi("host-key-1", "Ann", "rascal"), wish: [200, 200], ...lobby });
  room.join(b, { ...hi("guest-key-1", "Bob", "patrol"), ...lobby });
  run(room, 60);
  assert.deepEqual(last(a, "wait").people, [{ name: "Ann", role: "rascal", me: true }, { name: "Bob", role: "patrol", me: false }]);
  assert.ok(!sim() && !done.length && !last(a, "round"), "no clock and no score yet");
  room.message("guest-key-1", { t: "start" });
  assert.ok(!sim(), "only the host starts");
  // A phone that is busy sending the link may be away for a while.
  room.drop("host-key-1", a); run(room, 100);
  room.join(a, { ...hi("host-key-1", "Ann", "rascal"), ...lobby });
  assert.equal(last(b, "wait").people[0].name, "Ann");
  room.message("host-key-1", { t: "start" });
  assert.equal(last(a, "round").left, CONFIG.roundSeconds);
  assert.equal(last(b, "round").role, "patrol");
  assert.deepEqual(done.map((r) => r.name).sort(), ["Ann", "Bob"]);
  room.join(c, { ...hi("late-key-1", "Cas", "rascal"), ...lobby });
  assert.ok(last(c, "round") && !last(c, "wait"), "late friends go straight in");
});

test("when the host leaves the waiting room the next one may start", () => {
  const { room, sim } = setup(), a = wire(), b = wire();
  room.join(a, { ...hi("host-key-1", "Ann", "rascal"), lobby: true });
  room.join(b, { ...hi("guest-key-1", "Bob", "patrol"), lobby: true });
  room.drop("host-key-1", a, true); run(room, 0.2);
  assert.deepEqual(last(b, "wait").people.map((p) => p.name), ["Bob"]);
  room.message("guest-key-1", { t: "start" });
  assert.ok(sim());
});

test("public rooms never wait", () => {
  const room = new Room("pub-abcd", map, [{ x: 0, y: 0 }]), w = wire();
  room.join(w, { ...hi("somebody-1", "Ann", "rascal"), lobby: true });
  assert.ok(last(w, "round"));
});

test("team mates see each other on the map, opponents do not", () => {
  const { room, sim } = setup(), a = wire(), b = wire(), c = wire();
  room.join(a, { ...hi("host-key-1", "Ann", "rascal"), lobby: true });
  room.join(b, { ...hi("guest-key-1", "Bob", "rascal"), lobby: true });
  room.join(c, { ...hi("guest-key-2", "Cas", "patrol"), lobby: true });
  room.message("host-key-1", { t: "start" });
  calm(sim());
  const at = (n: string) => sim().state.actors.find((x: any) => x.name === n);
  at("Ann").pos = { x: -390, y: -390 }; at("Bob").pos = { x: 390, y: 380 }; at("Cas").pos = { x: 100, y: -390 };
  run(room, 0.2);
  assert.deepEqual(last(a, "s").mates, [["Bob", 390, 380]]);
  assert.deepEqual(last(b, "s").mates, [["Ann", -390, -390]]);
  assert.ok(!last(c, "s").mates);
});

test("being caught is the last word: no warning to run comes after it", () => {
  const { room, sim } = setup(), w = wire();
  room.join(w, hi("rascal-key", "Ras", "rascal"));
  calm(sim());
  const s = sim(), me = s.state.actors.find((a: any) => a.name === "Ras"), cop = s.state.actors.find((a: any) => a.role === "patrol");
  me.pos = { x: 0, y: 0 }; me.carrying = "small"; cop.pos = { x: 0.5, y: 0 };
  Object.assign(cop.brain, { goal: "chase", target: me.id, seen: { x: 0, y: 0 }, until: 6, think: 1, cool: 0 });
  run(room, 3);
  const told = w.got.filter((m: any) => m.t === "e").map((m: any) => m.e.type);
  assert.ok(told.includes("caught"));
  assert.equal(told.at(-1), "caught");
});

test("fireworks far from everybody do not stop the game", () => {
  const { room, sim } = setup(), w = wire();
  room.join(w, hi("patrol-key", "Pat", "patrol"));
  calm(sim());
  const me = sim().state.actors.find((a: any) => a.name === "Pat"), r = sim().state.actors.find((a: any) => a.role === "rascal");
  me.pos = { x: -390, y: -390 }; r.pos = { x: 390, y: 380 }; r.carrying = "small"; r.spots = [{ ...r.pos }]; r.igniting = 7.9; r.hold = true; r.speed = 0; r.brain.goal = "light";
  run(room, 0.5);
  assert.equal(last(w, "party").view, "sky");
  const left = sim().state.left; run(room, 1);
  assert.ok(sim().state.left < left - 0.9);
});

test("a bot that loses sight of a player hesitates and then gives up, although they are close", () => {
  const sim: any = new Sim(map, { centre: { x: 0, y: 0 }, humans: [{ id: "me", name: "Me", role: "rascal" }] }, () => 0.5), me = sim.actor("me"), bot = sim.state.actors.find((a: any) => a.role === "patrol");
  calm(sim);
  sim.state.actors = [me, bot];
  // The wall stands at x = 20, between the two.
  Object.assign(me, { pos: { x: 25, y: 0 }, carrying: "small" });
  Object.assign(bot, { pos: { x: 10, y: 0 }, tracks: ["me"] }); me.tracks = [bot.id];
  Object.assign(bot.brain, { goal: "chase", target: "me", seen: { x: 10, y: 5 }, until: 99, run: true, think: 1e9, path: [[10, 200]] });
  sim.tick(0.05);
  assert.equal(bot.speed, 0, "stops to look around");
  for (let t = 0; t < CONFIG.mistakes.forget + 0.5; t += 0.05) sim.tick(0.05);
  assert.deepEqual(me.tracks, [], "the player is free");
  assert.notEqual(bot.brain.goal, "chase");
});
