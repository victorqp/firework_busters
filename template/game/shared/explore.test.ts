import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import type { Pt } from "./places.ts";
import { gameMap, Sim } from "./sim.ts";

// A large town: streets every 60 m over 2.4 by 2.4 km.
const lines: Pt[][] = [];
for (let v = -1200; v <= 1200; v += 60) { const row: Pt[] = [], col: Pt[] = []; for (let u = -1200; u <= 1200; u += 60) { row.push([u, v]); col.push([v, u]); } lines.push(row, col); }
const map = gameMap(lines.map((line) => ({ kind: "foot", line })), [], []);
const dist = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y);
const dice = () => { let s = 5; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
const round = (role: "rascal" | "patrol", extra: any[] = []): any => new Sim(map, { centre: { x: 0, y: 0 }, humans: [{ id: "me", name: "Me", role }, ...extra] }, dice());
const run = (sim: any, seconds: number, each = () => {}) => { for (let t = 0; t < seconds; t += 0.05) { each(); sim.tick(0.05); } };

test("there are three dealers where the round begins and others all over the map", () => {
  const { pickups, zone } = round("rascal").state;
  assert.ok(pickups.slice(0, CONFIG.pickups).every((p: any) => dist(p, zone) < CONFIG.zoneRadius + 25));
  const rest = pickups.slice(CONFIG.pickups);
  assert.ok(rest.length > 12 && rest.every((p: any) => dist(p, zone) > CONFIG.zoneRadius - 25));
});

test("whoever buys gets launch spots of their own near there, and nobody else's change", () => {
  const sim = round("rascal", [{ id: "you", name: "You", role: "rascal" }]), me = sim.actor("me"), you = sim.actor("you"), far = sim.state.pickups.at(-1);
  you.pos = { ...sim.state.pickups[0] };
  assert.ok(sim.buy("you", "small"));
  const theirs = JSON.stringify(you.spots);
  me.pos = { ...far };
  assert.ok(sim.buy("me", "small"));
  assert.equal(me.spots.length, CONFIG.launchSpots);
  assert.ok(me.spots.every((p: any) => dist(p, far) < CONFIG.spotAway.to + 60));
  assert.equal(JSON.stringify(you.spots), theirs);
  // Somebody else's spot is no use, and after the launch they are gone.
  me.pos = { ...you.spots[0] }; assert.ok(!sim.spotNear(me) || me.spots.some((p: any) => dist(p, me.pos) < CONFIG.igniteRange));
  me.pos = { ...me.spots[1] }; me.hold = true; me.speed = 0; run(sim, CONFIG.fireworks.small.igniteSeconds + 0.5, () => { me.hold = true; });
  assert.ok(me.pending || me.warnings); assert.equal(me.spots.length, 0);
});

for (const role of ["rascal", "patrol"] as const) test(`a ${role} who goes exploring finds company there, and it does not appear before their eyes`, () => {
  const sim = round(role), me = sim.actor("me"), place = { x: 900, y: -840 };
  me.pos = { ...place };
  let popped = 0, with_ = 0, all = 0; const last = new Map<string, any>();
  run(sim, 60, () => {
    if (sim.state.left < CONFIG.roundSeconds - 15) { all++; if (sim.state.actors.some((a: any) => a.role !== role && dist(a.pos, me.pos) < 260)) with_++; }
    for (const a of sim.state.actors) if (a.bot) { const p = last.get(a.id); if ((!p || dist(p, a.pos) > 5) && last.size && dist(a.pos, me.pos) < 60) popped++; last.set(a.id, { ...a.pos }); }
  });
  assert.ok(with_ / all > 0.7, `an opponent around ${Math.round((100 * with_) / all)} % of the time`);
  assert.equal(popped, 0);
});

for (const role of ["rascal", "patrol"] as const) test(`a ${role} among people only, with nobody near, gets an opponent who was not seen to arrive`, () => {
  // Every place is taken by a person, and the others all stand far away.
  const extra = [...Array.from({ length: 5 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, role: "patrol" })), ...Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, name: `R${i}`, role: "rascal" }))], sim = round(role, extra), me = sim.actor("me"), place = { x: -600, y: 540 };
  for (const a of sim.state.actors) a.pos = { x: 1100, y: 1100 };
  me.pos = { ...place };
  let seen = 0; const known = new Set(sim.state.actors.map((a: any) => a.id));
  run(sim, 30, () => { for (const a of sim.state.actors) if (!known.has(a.id)) { known.add(a.id); if (dist(a.pos, me.pos) < 60) seen++; } });
  const came = sim.state.actors.filter((a: any) => a.bot && a.role !== role && dist(a.pos, place) < 250);
  assert.ok(came.length >= 1, `${came.length} came`);
  assert.equal(seen, 0);
  run(sim, 200);
  assert.ok(sim.state.actors.filter((a: any) => a.id.startsWith("extra") && a.role !== role).length <= CONFIG.company.most);
});

test("people who stick together get as many opponents as they are, and share them", () => {
  const sim = round("patrol", Array.from({ length: 3 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, role: "patrol" }))), place = { x: -700, y: 700 };
  const group = ["me", "p0", "p1", "p2"].map((id) => sim.actor(id)), foes = () => sim.state.actors.filter((a: any) => a.role === "rascal" && dist(a.pos, place) < CONFIG.company.reach + 30).length;
  run(sim, 90, () => group.forEach((a: any, i: number) => { a.pos = { x: place.x + i * 6, y: place.y }; a.tracks = []; }));
  assert.ok(foes() >= 3 && foes() <= 7, `${foes()} opponents for four people`);
  const size = (role: string) => sim.state.actors.filter((a: any) => a.role === role).length;
  assert.equal(size("patrol"), size("rascal"), "the teams stay as large as each other");
});

test("when somebody walks away an opponent goes along, and nobody anywhere is left without", () => {
  const sim = round("patrol"), me = sim.actor("me"); let alone = 0, all = 0;
  run(sim, 30);
  me.pos = { x: 900, y: 900 };
  run(sim, 200, () => { me.tracks = []; if (sim.state.left % 2 < 0.05) for (const a of sim.state.actors) { all++; if (!sim.state.actors.some((o: any) => o.role !== a.role && dist(o.pos, a.pos) < CONFIG.company.reach)) alone++; } });
  assert.ok(alone / all < 0.15, `${Math.round((100 * alone) / all)} % of the time without an opponent`);
  const size = (role: string) => sim.state.actors.filter((a: any) => a.role === role).length;
  assert.equal(size("patrol"), size("rascal"));
});

for (const [how, speed] of [["walks", CONFIG.walkSpeed], ["runs", CONFIG.runSpeed], ["cycles", CONFIG.bikeSpeed]] as const) test(`whoever ${how} on and on keeps meeting opponents, without anybody appearing before their eyes`, () => {
  const sim = round("patrol"), me = sim.actor("me"); let near = 0, all = 0, popped = 0, t = 0, way = 0, rest = false; const last = new Map<string, any>();
  // Round and round the whole town, along its streets.
  const ring = [[-1140, -1140], [1140, -1140], [1140, 1140], [-1140, 1140]], at = (d: number) => { const k = Math.floor(d / 2280) % 4, f = (d % 2280) / 2280, [a, b] = [ring[k], ring[(k + 1) % 4]]; return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f }; };
  run(sim, 300, () => {
    // Nobody runs for ever: out of breath they walk until they can again.
    if (how === "runs") { if (me.tired || me.stamina < 0.03) rest = true; else if (me.stamina > 0.95) rest = false; }
    const pace = rest ? CONFIG.walkSpeed : speed;
    t += 0.05; way += pace * 0.05; me.pos = at(way); me.speed = pace; me.onBike = how === "cycles"; me.tracks = [];
    if (t > 25) { all++; if (sim.state.actors.some((a: any) => a.role === "rascal" && dist(a.pos, me.pos) < CONFIG.company.reach)) near++; }
    for (const a of sim.state.actors) if (a.bot) { const p = last.get(a.id); if (last.size && (!p || dist(p, a.pos) > 5) && dist(a.pos, me.pos) < 55) popped++; last.set(a.id, { ...a.pos }); }
  });
  assert.equal(popped, 0);
  assert.ok(near / all > 0.6, `${Math.round((100 * near) / all)} % of the time somebody is near`);
  const size = (role: string) => sim.state.actors.filter((a: any) => a.role === role).length;
  assert.equal(size("patrol"), size("rascal")); assert.ok(size("patrol") <= CONFIG.minPerRole + CONFIG.company.most);
});
