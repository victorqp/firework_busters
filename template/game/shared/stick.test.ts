import assert from "node:assert/strict";
import { test } from "node:test";
import { onRadar, stickSpeed, rimSpot, stickTurn } from "./stick.ts";

const foot = { walk: 1.4, run: 5.5 }, close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("speed follows the push and never passes the caps", () => {
  assert.equal(stickSpeed(0.05, foot), 0);
  assert.equal(stickSpeed(0.45, foot), 1.4);
  close(stickSpeed(1, foot), 5.5);
  close(stickSpeed(3, foot), 5.5);
  close(stickSpeed(1, { ...foot, bike: 7 }), 7);
  for (let p = 0, last = 0; p <= 1; p += 0.01) { const v = stickSpeed(p, foot); assert.ok(v >= last - 1e-9); last = v; }
});

test("pushing right turns right, straight ahead does not turn", () => {
  assert.ok(stickTurn(1) < 0 && stickTurn(-1) > 0);
  assert.equal(Math.abs(stickTurn(0.1)), 0);
});

test("the radar is relative to where the player looks", () => {
  const north = onRadar(0, 50, 0, 1, 80); // facing north, target north: straight up
  close(north.x, 0); close(north.y, -50); assert.equal(north.pinned, false);
  const right = onRadar(50, 0, 0, 1, 80); // facing north, target east: to the right
  close(right.x, 50); close(right.angle, Math.PI / 2);
  const ahead = onRadar(500, 0, -Math.PI / 2, 1, 80); // facing east, target far east: up, on the rim
  close(ahead.x, 0); close(ahead.y, -80); assert.equal(ahead.pinned, true);
});

test("the sign of a hunter behind the player never jumps from one side to the other", () => {
  let last = rimSpot(Math.PI / 2);
  assert.ok(last.x < -0.8 && rimSpot(-Math.PI / 2).x > 0.8);
  // All the way round behind the back, in steps of a tenth of a radian.
  for (let a = Math.PI / 2; a < Math.PI * 1.5; a += 0.1) { const at = rimSpot(Math.atan2(Math.sin(a), Math.cos(a))); assert.ok(Math.hypot(at.x - last.x, at.y - last.y) < 0.12); last = at; }
  assert.ok(rimSpot(Math.PI).behind && Math.abs(rimSpot(Math.PI).x) < 0.01);
});
