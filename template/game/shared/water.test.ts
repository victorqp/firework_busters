import assert from "node:assert/strict";
import { test } from "node:test";
import type { Pt } from "./places.ts";
import { gameMap } from "./sim.ts";

// A canal from x 10 to 20 with a gap for the bridge along y = 0, and a pond with an island.
const south: Pt[][] = [[[10, -50], [20, -50], [20, -2.2], [10, -2.2]]], north: Pt[][] = [[[10, 2.2], [20, 2.2], [20, 50], [10, 50]]], pond: Pt[][] = [[[40, 10], [70, 10], [70, 40], [40, 40]], [[50, 20], [60, 20], [60, 30], [50, 30]]];
const map = gameMap([{ kind: "foot", line: [[0, 0], [30, 0]] }], [], [], [], undefined, [], [south, north, pond]);
const walk = (x: number, y: number, dx: number, dy: number, steps: number) => { const p = { x, y, z: 0 }; let bank = false; for (let i = 0; i < steps; i++) bank = map.surface.move(p, dx, dy) || bank; return { ...p, bank }; };

test("water stops people, the bridge lets them through", () => {
  const p = walk(5, 20, 0.1, 0, 300);
  assert.ok(p.x < 10.01 && p.bank);
  const q = walk(5, 0, 0.1, 0, 200);
  assert.ok(q.x > 24 && !q.bank);
});
test("nobody steps off the bridge into the canal, and one slides along the bank", () => {
  assert.ok(Math.abs(walk(15, 0, 0, 0.1, 100).y) < 2.3);
  const p = walk(9.95, 10, 0.1, 0.1, 100);
  assert.ok(p.y > 19 && p.x < 10.01);
});
test("islands are dry, and whoever is in the water gets out", () => {
  assert.ok(map.surface.wet(45, 25) && !map.surface.wet(55, 25));
  assert.ok(walk(12, 30, -0.1, 0, 60).x < 10);
});

test("the way in is never across a canal", () => {
  // A long street on either side of the water; the other one is closer.
  const map = gameMap([{ kind: "foot", line: [[0, -100], [0, 0], [0, 100]] }, { kind: "foot", line: [[40, -100], [40, 9], [40, 100]] }, { kind: "foot", line: [[0, -100], [40, -100]] }], [], [], [], undefined, [], [[[[5, -200], [24, -200], [24, 200], [5, 200]]]]);
  assert.deepEqual(map.nav.nodes[map.entry(26, 60)][0], 40);
  assert.deepEqual(map.nav.nodes[map.entry(3, 5)][0], 0);
});
