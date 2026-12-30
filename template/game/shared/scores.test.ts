import assert from "node:assert/strict";
import { test } from "node:test";
import { addGame, ranking, validSolo } from "./scores.ts";

test("games and rewards add up per player", () => {
  let s = addGame([], "Anna", 120);
  s = addGame(s, "Bram", 60);
  s = addGame(s, "anna", 80);
  assert.deepEqual(ranking(s), [{ name: "anna", games: 2, money: 200, place: 1 }, { name: "Bram", games: 1, money: 60, place: 2 }]);
});

test("ties share a place and fewer games ranks higher", () => {
  const s = [{ name: "C", games: 2, money: 50 }, { name: "A", games: 1, money: 50 }, { name: "B", games: 1, money: 50 }];
  assert.deepEqual(ranking(s).map((r) => [r.name, r.place]), [["A", 1], ["B", 1], ["C", 3]]);
});

test("solo rounds are checked before they count", () => {
  const good = { id: "abcdefgh1", key: "abcdefgh2", name: "Ann", money: 120 };
  assert.ok(validSolo(good));
  for (const wrong of [{ money: 1.5 }, { money: -1 }, { money: 5001 }, { money: "9" }, { key: "x" }, { id: "'; drop" }, { name: 3 }]) assert.ok(!validSolo({ ...good, ...wrong }));
  assert.ok(!validSolo(null) && !validSolo("text"));
});
