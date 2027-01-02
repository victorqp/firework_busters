import assert from "node:assert/strict";
import { test } from "node:test";
import { footing } from "./footing.ts";
import { HouseParts, house } from "./houses.ts";
import type { Building, World } from "./world.ts";

// Eight by eight metres and nine high, looking south, with a hollow of 1.8 by 2.5 metres in its left front corner.
const box = (extra: object = {}): Building => {
  const v: number[] = [], at = (x: number, y: number, z: number) => v.push(x, y, z) / 3 - 1, T = 900, H = 265;
  const w = [
    [[at(0, 0, H), at(180, 0, H), at(180, 0, 0), at(800, 0, 0), at(800, 0, T), at(0, 0, T)]],
    [[at(800, 0, 0), at(800, 800, 0), at(800, 800, T), at(800, 0, T)]],
    [[at(800, 800, 0), at(0, 800, 0), at(0, 800, T), at(800, 800, T)]],
    [[at(0, 800, 0), at(0, 250, 0), at(0, 250, H), at(0, 0, H), at(0, 0, T), at(0, 800, T)]],
    [[at(0, 250, 0), at(180, 250, 0), at(180, 250, H), at(0, 250, H)]],
    [[at(180, 250, 0), at(180, 0, 0), at(180, 0, H), at(180, 250, H)]],
  ];
  return { id: "t", y: 2004, f: 3, o: [0, 0], v, r: [[[at(0, 0, T), at(800, 0, T), at(800, 800, T), at(0, 800, T)]]], w, c: [-1, -1, -1, -1], s: -1, e: [1, 1, 1, 1, 1, 1], d: 0, g: 0, n: "7", q: 0, t: 0, p: [],
    i: [[[0, 0, 180, 0, 0, 250, -180, 0], H, [18, 18]]], ...extra } as unknown as Building;
};
const world = (layouts: object[] = []): World => ({ palette: [], styles: [], layouts, landmarks: [], names: ["Test"] }) as unknown as World;
/** Doors and windows that were drawn: middle on the map, lower edge. */
const openings = (b: Building, w: World) => {
  const parts = new HouseParts(), out: { door: boolean; x: number; y: number; z: number }[] = [];
  for (const _ of house(b, w, parts, false, null, () => {}));
  const pos = parts.openings.pos.attribute(3).array, kind = parts.openings.kind.attribute(4).array;
  for (let i = 0, k = 0; i < pos.length; i += 18, k += 24) out.push({ door: kind[k] < 0, x: (pos[i] + pos[i + 6]) / 2, y: -(pos[i + 2] + pos[i + 8]) / 2, z: pos[i + 1] });
  return out;
};

test("the front door is at the back of the hollow below the first floor", () => {
  const doors = openings(box(), world()).filter((o) => o.door);
  assert.equal(doors.length, 1, JSON.stringify(doors));
  assert.ok(Math.abs(doors[0].y - 2.5) < 0.1 && doors[0].x > 0 && doors[0].x < 1.8, JSON.stringify(doors));
});

test("nothing hangs in the opening, also when a photo was read a little beside it", () => {
  const layout = { width: 8, parts: [["door", 1.4, 0, 1, 2.3, 1], ["window", 1.2, 0.5, 2.6, 2, 2], ["window", 4, 3.6, 2, 1.5, 2]] }, all = openings(box({ l: 0 }), world([layout]));
  const door = all.find((o) => o.door)!;
  assert.ok(Math.abs(door.y - 2.5) < 0.1, "the door moved to where it was surveyed");
  for (const o of all) if (o.z < 2.3 && Math.abs(o.y) < 0.1) assert.ok(o.x > 1.8, `something in the opening at ${o.x}`);
});

test("a house gets a door when the photo says that it is not in the front", () => {
  const all = openings(box({ l: 0, i: undefined, w: box().w.slice(1, 3).concat([[[2, 3, 4, 5]]] as never), e: [1, 1, 1], d: 2 }), world([{ width: 6.2, parts: [["window", 1, 0.5, 3, 2, 2], ["sidedoor", 0, 0, 0, 0]] }]));
  const doors = all.filter((o) => o.door);
  assert.equal(doors.length, 1);
  assert.ok(Math.abs(doors[0].y) > 0.5, "not in the front");
});

test("nobody bumps into a wall that hangs over a hollow", () => {
  const b = box(), low = (i: number) => b.v[i * 3 + 2] < 100, xy = (i: number) => [b.v[i * 3], b.v[i * 3 + 1]];
  const pieces = b.w.flatMap((f) => footing(f[0], low, b.k, true)).map(([p, q]) => [xy(p), xy(q)]);
  // Somebody walks straight in from the street, to just before the door.
  for (let y = -50; y < 240; y += 10) for (const [[ax, ay], [bx, by]] of pieces) if (ay === by && Math.abs(ay - y) < 5) assert.ok(Math.max(ax, bx) <= 0 || Math.min(ax, bx) >= 180, `a wall across the hollow at ${y}`);
  assert.ok(pieces.some(([p, q]) => p[1] === 250 && q[1] === 250), "the back of it is solid");
  // Without a hollow nothing changes: corners a little higher than the ground do not open a wall.
  assert.deepEqual(footing([0, 1, 2, 3], (i) => i !== 1, [], false), [[0, 2], [2, 3]]);
});
