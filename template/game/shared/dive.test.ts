import assert from "node:assert/strict";
import { test } from "node:test";
import { divePose, heightFor, type DivePlan } from "./dive.ts";

const plan: DivePlan = { from: { x: 0, y: 0, height: 900 }, to: { x: 200, y: -100, eye: 1.65 }, along: 2, facing: -2.5 };
const close = (a: number, b: number, d = 1e-6) => assert.ok(Math.abs(a - b) <= d, `${a} != ${b}`);

test("the dive starts as the map view: above its middle, looking down, north up", () => {
  const p = divePose(plan, 0);
  close(p.x, 0); close(p.y, 0); close(p.height, 900, 0.5); close(p.pitch, -Math.PI / 2, 0.01); close(p.yaw, 0);
  close(heightFor(1260.3), 900, 0.5);
});

test("it ends at eye height in the street, level and facing the chosen spot", () => {
  const p = divePose(plan, 1);
  close(p.x, 200, 1e-3); close(p.y, -100, 1e-3); close(p.height, 1.65, 1e-3); close(p.pitch, 0, 1e-6);
  close(Math.cos(p.yaw), Math.cos(-2.5)); close(Math.sin(p.yaw), Math.sin(-2.5)); close(p.fov, 70, 1e-6);
});

test("the way down is smooth and never below eye height", () => {
  let last = divePose(plan, 0);
  for (let t = 0.005; t <= 1; t += 0.005) {
    const p = divePose(plan, t);
    assert.ok(p.height >= 1.65 - 1e-6 && p.height <= last.height + 1e-6, `height at ${t}: ${p.height}`);
    const jump = Math.hypot(p.x - last.x, p.y - last.y, p.height - last.height);
    assert.ok(jump < 5 + last.height * 0.12, `jump at ${t}: ${jump}`);
    assert.ok(Math.abs(p.pitch - last.pitch) < 0.09, `pitch at ${t}`);
    last = p;
  }
});
