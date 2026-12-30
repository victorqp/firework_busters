import assert from "node:assert/strict";
import { test } from "node:test";
import { Network } from "./roads.ts";

test("traffic follows connected roads and respects one-way streets", () => {
  const n = new Network();
  n.add([[0, 0], [10, 0], [20, 0]], true, 30);
  n.add([[20, 0], [20, 10]], false, 30);
  assert.equal(n.nodes.length, 4);
  const a = n.next(0, 1, 0.5)!;
  assert.deepEqual(n.nodes[a.to], [20, 0]);
  const b = n.next(1, a.to, 0.5)!;
  assert.deepEqual(n.nodes[b.to], [20, 10]);
  const back = n.next(a.to, b.to, 0.5)!; // dead end: turn round
  assert.deepEqual(n.nodes[back.to], [20, 0]);
  const again = n.next(b.to, a.to, 0.5)!; // may not enter the one-way street from its end, so back again
  assert.deepEqual(n.nodes[again.to], [20, 10]);
});
