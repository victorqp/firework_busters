import assert from "node:assert/strict";
import { test } from "node:test";
import { Surface, type DeckSegment } from "./surface.ts";

// A ramp up from x = 0 to 100 (6 m high), then a level bridge to x = 150.
const decks: DeckSegment[] = [[0, 0, 0, 100, 0, 6, 1.75], [100, 0, 6, 150, 0, 6, 1.75]];
const walk = (p: { x: number; y: number; z: number }, dx: number, dy: number, n: number) => {
  const s = new Surface(decks);
  for (let i = 0; i < n; i++) s.move(p, dx, dy);
  return p;
};

test("a ramp leads up onto the bridge", () => {
  const p = walk({ x: -2, y: 0, z: 0 }, 0.2, 0, 700);
  assert.ok(p.x > 130 && Math.abs(p.z - 6) < 0.01, JSON.stringify(p));
});

test("one can pass under the bridge and stays on the ground", () => {
  const p = walk({ x: 130, y: -10, z: 0 }, 0, 0.2, 100);
  assert.ok(p.y > 9 && p.z === 0, JSON.stringify(p));
});

test("the railing keeps people on the bridge", () => {
  const p = walk({ x: 130, y: 0, z: 6 }, 0.05, 0.2, 60);
  assert.ok(p.y <= 1.75 && p.z === 6 && p.x > 130, JSON.stringify(p));
});

test("the side of a ramp cannot be walked into", () => {
  const p = walk({ x: 25, y: -6, z: 0 }, 0, 0.2, 60);
  assert.ok(p.y < -1.7 && p.z === 0, JSON.stringify(p));
});
