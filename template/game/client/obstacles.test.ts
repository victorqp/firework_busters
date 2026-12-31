import assert from "node:assert/strict";
import { test } from "node:test";
import { Surface } from "../shared/surface.ts";
import { Obstacles } from "./scene.ts";

/** A quay: water from x = 0 on, and a car parked right along it. */
function quay() {
  const surface = new Surface([]), cars = new Obstacles();
  surface.wet = (x) => x > 0;
  cars.addBox([[-2.2, -2], [-0.4, -2], [-0.4, 2], [-2.2, 2]]);
  return { walk: (p: { x: number; y: number; z: number }, dx: number, dy: number, steps: number) => { for (let i = 0; i < steps; i++) surface.step(p, dx, dy, (q) => cars.resolve(q, 0.35)); return p; } };
}
const inside = (p: { x: number; y: number }) => p.x > -2.2 && p.x < -0.4 && p.y > -2 && p.y < 2;

test("nobody gets into a car that is parked along the water, from whichever side they come", () => {
  const { walk } = quay();
  for (let deg = 0; deg < 360; deg += 5) for (const [x, y] of [[-0.05, 3], [-0.05, -3], [-4, 0], [-1, 4], [-0.02, 0]]) {
    const p = walk({ x, y, z: 0 }, Math.cos((deg * Math.PI) / 180) * 0.2, Math.sin((deg * Math.PI) / 180) * 0.2, 60);
    assert.ok(!inside(p), `${x},${y} towards ${deg} ends in the car`);
    assert.ok(p.x <= 0, `${x},${y} towards ${deg} ends in the water`);
  }
});

test("whoever is inside something closed all the same can walk out", () => {
  const p = quay().walk({ x: -1.3, y: 0, z: 0 }, -0.2, 0, 20);
  assert.ok(p.x < -2.5);
});
