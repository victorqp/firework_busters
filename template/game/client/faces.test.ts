import assert from "node:assert/strict";
import { test } from "node:test";
import { behind, type Face } from "./faces.ts";
import { under, vaultWalls, type Vaults } from "./vaults.ts";

// A wall along the x axis that looks south: seen from there, left is west.
const face: Face = { at: [0, 0, 20, 0], parts: [] };

test("a wall behind a measured face is left to that face", () => {
  assert.equal(behind([face], [2, 0.4], [18, 0.4], [0, -1]), true);
  assert.equal(behind([face], [2, 0.4], [18, 0.4], [0, 1]), false, "the other side of the building is not");
  assert.equal(behind([face], [30, 0], [44, 0], [0, -1]), false, "nor is the wall of a neighbour");
  assert.equal(behind([face], [2, 9], [18, 9], [0, -1]), false, "nor one that stands far back");
});

test("the doors of a hall stand open and its roof covers what is below it", () => {
  const hall: Vaults = { kind: "vaults", name: "", at: [0, 0], building: "", front: [0, 0, 60, 0], deep: 30, count: 6, crown: 9, valley: 7, glass: 4, floor: [], signs: [], doors: [{ side: "left", open: [[5, 10]] }] };
  assert.equal(under(hall, 30, 15), true);
  assert.equal(under(hall, 30, -5), false);
  const walls = vaultWalls(hall);
  assert.equal(walls.length, 2);
  assert.ok(walls.every(([[ax, ay], [bx, by]]) => ax === 0 && bx === 0 && !(Math.min(ay, by) < 7.5 && Math.max(ay, by) > 7.5)));
});
