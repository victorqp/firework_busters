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

test("whoever buys far away lights close by, and the places of others stay", () => {
  const sim = round("rascal", [{ id: "you", name: "You", role: "rascal" }]), me = sim.actor("me"), you = sim.actor("you"), far = sim.state.pickups.at(-1);
  you.pos = { ...sim.state.pickups[0] };
  assert.ok(sim.buy("you", "small"));
  const theirs = JSON.stringify(sim.state.spots);
  me.pos = { ...far };
  assert.ok(sim.buy("me", "small"));
  const mine = sim.state.spots.filter((p: any) => dist(p, far) < CONFIG.spotAway.to + 60);
  assert.equal(mine.length, CONFIG.launchSpots);
  assert.ok(JSON.parse(theirs).every((p: any) => sim.state.spots.some((q: any) => dist(p, q) < 1)));
});

for (const role of ["rascal", "patrol"] as const) test(`a ${role} who goes exploring finds company there, and it does not appear before their eyes`, () => {
  const sim = round(role), me = sim.actor("me"), place = { x: 900, y: -840 };
  me.pos = { ...place };
  let popped = 0; const last = new Map<string, any>();
  run(sim, 40, () => { for (const a of sim.state.actors) if (a.bot) { const p = last.get(a.id); if (p && dist(p, a.pos) > 5 && dist(a.pos, me.pos) < 60) popped++; last.set(a.id, { ...a.pos }); } });
  const foes = sim.state.actors.filter((a: any) => a.bot && a.role !== role && dist(a.pos, place) < 300);
  assert.ok(foes.length >= 2, `${foes.length} of the other team`);
  assert.equal(popped, 0);
  assert.ok(sim.state.spots.some((p: any) => dist(p, place) < 300));
  // Back where it began everything is as before.
  me.pos = { x: 0, y: 0 }; run(sim, 8);
  assert.ok(sim.state.actors.every((a: any) => !a.brain?.host));
});
