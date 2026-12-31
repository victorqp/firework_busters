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

test("the quick search finds the same as looking through everything", () => {
  const net = new Network(); let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 400; i++) net.add([[r() * 900 - 450, r() * 900 - 450], [r() * 900 - 450, r() * 900 - 450]], false, 0);
  for (let i = 0; i < 200; i++) {
    const [x, y] = [r() * 1400 - 700, r() * 1400 - 700], d = (n: number) => Math.hypot(net.nodes[n][0] - x, net.nodes[n][1] - y), all = net.nodes.map((_, n) => n);
    assert.equal(d(net.nearest(x, y)), Math.min(...all.map(d)));
    assert.equal(new Set(net.near(x, y, 30, 120).map((l) => l.from)).size, all.filter((n) => d(n) >= 30 && d(n) <= 120).length);
  }
});

test("no cars on a loose bit of road", () => {
  const n = new Network();
  n.add([[0, 0], [40, 0]], false, 30);
  n.add([[100, 0], [300, 0], [300, 200]], true, 30);
  n.closeStubs(250);
  assert.equal(n.near(20, 0, 0, 50).length, 0);
  assert.equal(n.near(300, 0, 0, 10).length, 1);
});
