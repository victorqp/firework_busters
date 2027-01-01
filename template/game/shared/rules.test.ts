import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import * as r from "./rules.ts";

const at = (x: number) => ({ x, y: 0 });
const pair = (gap: number) => [r.newPlayer("p", "patrol", at(0)), r.newPlayer("r", "rascal", at(gap))] as const;

test("walking disguises a player, running reveals them", () => {
  const [patrol, rascal] = pair(30);
  rascal.speed = CONFIG.walkSpeed;
  assert.equal(r.recognises(patrol, rascal, true), false);
  rascal.speed = CONFIG.runSpeed;
  assert.equal(r.recognises(patrol, rascal, true), true);
  assert.equal(r.recognises(patrol, rascal, false), false);
});

test("the reward is paid only after escaping", () => {
  const rascal = r.newPlayer("r", "rascal", at(0));
  assert.ok(r.buyFirework(rascal, "small"));
  assert.ok(r.startIgniting(rascal));
  assert.equal(r.tick(rascal, 7), null);
  assert.equal(r.tick(rascal, 1), "launched");
  assert.equal(rascal.money, CONFIG.startMoney - CONFIG.fireworks.small.price);
  rascal.pos = at(CONFIG.escapeRadius - 1);
  assert.equal(r.tick(rascal, 1), null);
  rascal.pos = at(CONFIG.escapeRadius);
  assert.equal(r.tick(rascal, 1), "escaped");
  assert.equal(rascal.money, CONFIG.startMoney - CONFIG.fireworks.small.price + CONFIG.fireworks.small.reward);
});

test("a catch needs range and evidence", () => {
  const [patrol, rascal] = pair(CONFIG.catchReach + 0.5);
  rascal.carrying = "small";
  assert.deepEqual(r.attemptCatch(patrol, rascal), { ok: false, reason: "too-far" });
  rascal.pos = at(1);
  assert.deepEqual(r.attemptCatch(patrol, rascal), { ok: true, confiscated: "firework", penalised: false });
  assert.equal(patrol.money, CONFIG.startMoney + CONFIG.catchReward);
  assert.deepEqual(r.attemptCatch(patrol, rascal), { ok: false, reason: "innocent" });
  assert.equal(patrol.money, CONFIG.startMoney + CONFIG.catchReward, "that costs nothing");
});

test("the fifth warning costs half the money and time", () => {
  const [patrol, rascal] = pair(0.5);
  for (let i = 1; i <= 5; i++) {
    rascal.carrying = "small";
    const result = r.attemptCatch(patrol, rascal);
    assert.equal(result.ok && result.penalised, i === 5);
  }
  assert.deepEqual([rascal.money, rascal.warnings, rascal.penalty], [CONFIG.startMoney / 2, 0, 60]);
  assert.equal(r.buyFirework(rascal, "small"), false);
});

test("bikes block lighting and catching", () => {
  const [patrol, rascal] = pair(0.5);
  rascal.carrying = "small";
  rascal.onBike = patrol.onBike = true;
  assert.equal(r.startIgniting(rascal), false);
  assert.equal(r.attemptCatch(patrol, rascal).ok, false);
});

test("bots balance the roles and scale with the zone", () => {
  assert.deepEqual(r.botsNeeded({ patrol: 1, rascal: 0 }, 100_000), { patrol: 4, rascal: 5 });
  assert.deepEqual(r.botsNeeded({ patrol: 7, rascal: 2 }, 100_000), { patrol: 0, rascal: 5 });
  assert.deepEqual(r.botsNeeded({ patrol: 0, rascal: 0 }, 5_000_000), { patrol: 15, rascal: 15 });
});

test("the trophy names the region being played", () => {
  assert.equal(r.catchTrophy("Meerhoven"), "Thank you for protecting Meerhoven!");
  assert.equal(r.catchTrophy("Strijp"), "Thank you for protecting Strijp!");
});

test("a broke rascal can still get a small firework", () => {
  const rascal = r.newPlayer("r", "rascal", at(0));
  rascal.money = 7;
  assert.equal(r.buyFirework(rascal, "medium"), false);
  assert.equal(r.buyFirework(rascal, "small"), true);
  assert.equal(rascal.money, 0);
});

test("the first money is enough for three small fireworks", () => {
  const rascal = r.newPlayer("r", "rascal", at(0));
  for (let i = 0; i < 3; i++) { assert.equal(r.priceFor(rascal, "small"), CONFIG.fireworks.small.price); assert.ok(r.buyFirework(rascal, "small")); rascal.carrying = null; }
  assert.equal(rascal.money, 0);
  assert.ok(r.buyFirework(rascal, "small"), "and after that one more for nothing");
});
