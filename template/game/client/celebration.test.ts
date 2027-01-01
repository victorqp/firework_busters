import assert from "node:assert/strict";
import { test } from "node:test";
import { newYear } from "./celebration.ts";

test("the sky shows the year that begins this winter, before and after midnight", () => {
  assert.equal(newYear(new Date(2026, 11, 31, 23, 59)), 2027);
  assert.equal(newYear(new Date(2027, 0, 1, 0, 1)), 2027);
  assert.equal(newYear(new Date(2027, 11, 31, 22, 0)), 2028);
});
