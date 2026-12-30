import assert from "node:assert/strict";
import { test } from "node:test";
import { insideRing, snapToWay, type Pt } from "./places.ts";

test("points are inside or outside the region", () => {
  const square: Pt[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(insideRing([5, 5], square), true);
  assert.equal(insideRing([15, 5], square), false);
});

test("a start address lands on the nearest way, facing the house", () => {
  const s = snapToWay([5, 8], [[[0, 0], [10, 0]], [[0, 50], [10, 50]]]);
  assert.deepEqual([s.x, s.y], [5, 0]);
  assert.equal(Math.abs(s.yaw), 0); // house to the north, so facing north
  const east = snapToWay([8, 5], [[[0, 0], [0, 10]]]);
  assert.equal(east.yaw, -Math.PI / 2);
});
