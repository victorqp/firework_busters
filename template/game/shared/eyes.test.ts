import assert from "node:assert/strict";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import { Cover, inFront } from "./cover.ts";
import { gameMap, Sim } from "./sim.ts";

const line = Array.from({ length: 41 }, (_, i): [number, number] => [0, -200 + i * 10]);
/** One street to the north, with a large tree at (1, 20) and a high hedge across at y = 60. */
const map = () => gameMap([{ kind: "foot", line }], [], [], [], undefined, [], [], new Cover([[1, 20]], [[-5, 60, 5, 60]]));
const NORTH = 0, SOUTH = Math.PI;
/** A patrol at the origin and a rascal with fireworks, both moved by hand like people; or both bots. */
function two(bot = false) {
  const sim: any = new Sim(map(), { centre: { x: 0, y: 0 }, humans: [{ id: "p", name: "P", role: "patrol" }, { id: "r", name: "R", role: "rascal" }] }, () => 0.5);
  sim.state.actors = sim.state.actors.filter((a: any) => a.id === "p" || a.id === "r");
  const p = sim.actor("p"), r = sim.actor("r");
  Object.assign(p, { pos: { x: 0, y: 0 }, yaw: NORTH, speed: 0, bot }); Object.assign(r, { pos: { x: 0, y: 7 }, speed: 2.9, carrying: "small", bot });
  return { sim, p, r };
}

for (const bot of [false, true]) test(`a ${bot ? "bot" : "person"} of the patrol sees what is in front and not what is behind`, () => {
  const { sim, p, r } = two(bot);
  assert.ok(sim.suspects(p, r), "in front");
  p.yaw = SOUTH;
  assert.ok(!sim.suspects(p, r), "behind the back");
  p.yaw = Math.PI / 2;
  assert.ok(!sim.suspects(p, r), "to the side");
  p.yaw = SOUTH; r.speed = CONFIG.runSpeed;
  assert.ok(sim.suspects(p, r), "running is heard");
  r.speed = 2.9; r.pos = { x: 0, y: 2 };
  assert.ok(sim.suspects(p, r), "so close that it is noticed");
});

test("lighting is heard close by, not from afar", () => {
  const { sim, p, r } = two();
  p.yaw = SOUTH; r.igniting = 3; r.speed = 0;
  assert.ok(sim.suspects(p, r));
  r.pos = { x: 0, y: 11.5 };
  assert.ok(!sim.suspects(p, r));
  p.yaw = NORTH;
  assert.ok(sim.suspects(p, r));
});

test("a tree hides whoever stands close behind it, not a runner or somebody beside it", () => {
  const { sim, p, r } = two();
  Object.assign(p, { pos: { x: 1, y: 13 } }); r.igniting = 2; r.speed = 0; r.pos = { x: 1, y: 21 };
  assert.ok(!sim.sees(p, r), "behind the trunk");
  r.pos = { x: 2.6, y: 21 };
  assert.ok(sim.sees(p, r), "beside it");
  r.pos = { x: 1, y: 24 };
  assert.ok(sim.sees(p, r), "too far behind it");
  r.pos = { x: 1, y: 21 }; r.speed = CONFIG.runSpeed;
  assert.ok(sim.sees(p, r), "running");
  r.speed = 0; p.pos = { x: 1, y: 19 };
  assert.ok(sim.sees(p, r), "the patrol comes round the tree");
});

test("nobody looks over a high hedge", () => {
  const { sim, p, r } = two();
  p.pos = { x: 0, y: 57 }; r.pos = { x: 0, y: 63 };
  assert.ok(!sim.sees(p, r));
});

test("a chase goes on when the patrol looks away, and a bot loses who slips behind a tree", () => {
  const { sim, p, r } = two();
  sim.follow(); assert.deepEqual(p.tracks, ["r"]);
  p.yaw = SOUTH; sim.follow();
  assert.deepEqual(p.tracks, ["r"], "knows where the other is");
  p.pos = { x: 1, y: 10 }; r.pos = { x: 1, y: 21 }; r.speed = 0;
  assert.ok(!sim.inView(p, r), "but does not see through the tree");
});

test("a bot with fireworks waits behind the tree while the patrol looks its way, and lights them when it is gone", () => {
  const { sim, p, r } = two();
  r.bot = true; r.brain = { goal: "idle", path: [], think: 0, until: 0, cool: 0, target: null, seen: null, noticed: 0, run: false };
  r.pos = { x: 0, y: 22 }; r.yaw = SOUTH; r.spots = [{ x: 0, y: 24 }]; p.pos = { x: 1, y: 2 };
  for (let i = 0; i < 120; i++) { p.speed = 0; sim.tick(0.05); }
  assert.equal(r.igniting, null);
  assert.ok(!sim.sees(p, r), `hidden at ${r.pos.x.toFixed(1)}, ${r.pos.y.toFixed(1)}`);
  p.pos = { x: 0, y: -120 }; let lit = false;
  for (let i = 0; i < 300; i++) { sim.tick(0.05); lit ||= r.igniting !== null; }
  assert.ok(lit, "then it goes on");
});

test("in front is measured the way players turn", () => {
  assert.ok(inFront({ x: 0, y: 0 }, 0, { x: 0, y: 5 })); // yaw 0 looks north
  assert.ok(inFront({ x: 0, y: 0 }, Math.PI / 2, { x: -5, y: 0 })); // turning left
  assert.ok(!inFront({ x: 0, y: 0 }, 0, { x: 5, y: 0 }));
});
