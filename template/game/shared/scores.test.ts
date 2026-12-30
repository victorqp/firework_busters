import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CONFIG } from "./config.ts";
import { cleanName, sameName } from "./protocol.ts";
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

test("more winnings in the same round do not count as another game", () => {
  assert.deepEqual(addGame(addGame([], "Ann", 0), "Ann", 60, 0), [{ name: "Ann", games: 1, money: 60 }]);
});

// Scores of real people live in the database of the Board class. These things would lose them.
test("an update cannot wipe the leaderboard", () => {
  const worker = readFileSync("template/game/server/worker.ts", "utf8"), config = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  assert.ok(!/DROP TABLE|deleteAll|DELETE FROM (scores|solo)\b/i.test(worker), "scores are never deleted");
  for (const table of ["scores", "solo"]) assert.ok(worker.includes(`CREATE TABLE IF NOT EXISTS ${table} (key TEXT PRIMARY KEY, name TEXT NOT NULL, games INTEGER NOT NULL, money INTEGER NOT NULL)`), `${table} keeps its columns`);
  assert.equal(config.name, "firework-busters");
  assert.ok(config.durable_objects.bindings.some((b: any) => b.name === "BOARD" && b.class_name === "Board"));
  assert.ok(!config.migrations.some((m: any) => m.deleted_classes || m.renamed_classes));
  assert.ok(!/BOARD\.idFromName\((?!CONFIG\.leaderboard\))/.test(worker) && CONFIG.leaderboard === "meerhoven", "found under the same name");
});

test("short nicknames are fine, but there has to be a letter or number", () => {
  assert.deepEqual(["V", "7", " Jo  Ann ", ".", "🎆", "", 5].map(cleanName), ["V", "7", "Jo Ann", null, null, null, null]);
  assert.equal(sameName("VV"), sameName("vv"));
});
