import assert from "node:assert/strict";
import { test } from "node:test";
import { gameMap } from "../shared/sim.ts";
import { Guide } from "./guide.ts";

// Two streets with a canal between them, and one bridge at y = 60.
const map = gameMap([{ kind: "foot", line: [[0, 0], [0, 30], [0, 60], [0, 90]] }, { kind: "foot", line: [[0, 60], [30, 60]] }, { kind: "foot", line: [[30, 0], [30, 30], [30, 60]] }], [], [], [], undefined, [],
  [[[[5, -50], [25, -50], [25, 58], [5, 58]]], [[[5, 62], [25, 62], [25, 150], [5, 150]]]]);

test("the arrow leads to the bridge, not into the canal", () => {
  const guide = new Guide(map), way = guide.towards({ x: 1, y: 0 }, { x: 30, y: 0 }, 0);
  assert.ok(way.y > 25 && Math.abs(way.x) < 5, `points at ${way.x},${way.y}`);
  assert.ok(way.metres > 140 && way.metres < 160, `${way.metres} m`);
});
test("on the bridge it points across, and close by straight at the goal", () => {
  assert.equal(new Guide(map).towards({ x: 0, y: 60 }, { x: 30, y: 0 }, 0).x, 30);
  const near = new Guide(map).towards({ x: 30, y: 30 }, { x: 31, y: 0 }, 0);
  assert.deepEqual([near.x, near.y], [31, 0]);
});

test("the closest dealer is the one with the shortest walk", () => {
  const guide = new Guide(map), places = [{ x: 30, y: 0 }, { x: 0, y: 60 }], me = { x: 0, y: 0 };
  const walk = (p: { x: number; y: number }) => new Guide(map).towards(me, p, 0).metres, best = guide.closest(me, places, 0);
  assert.ok(places.every((p) => walk(best) <= walk(p) + 1e-6));
  // It stays the same one for a moment, also when the player moves a little.
  assert.equal(guide.closest({ x: 1, y: 1 }, places, 500), best);
});

test("halfway down a long street with a fence beside it the arrow does not turn round", () => {
  // The fence hides the far end from whoever walks a step beside the middle of the street.
  const street = gameMap([{ kind: "foot", line: [[0, 0], [0, 100], [40, 100]] }, { kind: "foot", line: [[0, 0], [-40, 0]] }], [], [], [], undefined, [[1, 50, 3, 52]]);
  let me = { x: 2, y: 20 };
  for (let t = 0; t < 200 && Math.hypot(me.x - 40, me.y - 100) > 5; t++) {
    const to = new Guide(street).towards(me, { x: 40, y: 100 }, 0), d = Math.hypot(to.x - me.x, to.y - me.y) || 1;
    assert.ok(to.y >= me.y - 1, `at ${me.y.toFixed(0)} m it points back to ${to.y.toFixed(0)}`);
    me = { x: me.x + ((to.x - me.x) / d) * 1.5, y: me.y + ((to.y - me.y) / d) * 1.5 };
  }
  assert.ok(Math.hypot(me.x - 40, me.y - 100) <= 5, "gets there");
});
