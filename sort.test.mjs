import test from "node:test";
import assert from "node:assert/strict";
import { sortList, SORTS } from "../public/js/sort.js";

const W = [
  { id: "a", name: "דנה", filled: 0, updatedMs: 5, days: 2, levelRank: 1, needs: 0, missing: 1, regular: 1 },
  { id: "b", name: "אבי", filled: 1, updatedMs: 9, days: 0, levelRank: 0, needs: 1, missing: 0, regular: 0 },
  { id: "c", name: "גלית", filled: 1, updatedMs: 1, days: 5, levelRank: 2, needs: 0, missing: 0, regular: 1 },
  { id: "d", name: "בני", filled: 0, updatedMs: 0, days: 1, levelRank: 999, needs: 0, missing: 0, regular: 0 },
];
const ids = (key, regularLast = false) => sortList(W, { key, regularLast, info: (w) => w }).map((w) => w.id).join("");

test("default keeps the base order", () => assert.equal(ids("team"), "abcd"));
test("filled first, stable", () => assert.equal(ids("filledFirst"), "bcad"));
test("filled first with regulars last", () => assert.equal(ids("filledFirst", true), "bdca"));
test("regulars last alone", () => assert.equal(ids("team", true), "bdac"));
test("not filled first", () => assert.equal(ids("notFilledFirst"), "adbc"));
test("recent", () => assert.equal(ids("recent"), "bacd"));
test("days", () => { assert.equal(ids("daysDesc"), "cadb"); assert.equal(ids("daysAsc"), "bdac"); });
test("level, unknown last", () => assert.equal(ids("level"), "bacd"));
test("name in Hebrew order", () => assert.equal(ids("name"), "bdca"));
test("needs and missing", () => { assert.equal(ids("needsFirst"), "bacd"); assert.equal(ids("missingFirst"), "abcd"); });
test("unknown key falls back to base order", () => assert.equal(ids("nope"), "abcd"));
test("does not change the input", () => { sortList(W, { key: "name", info: (w) => w }); assert.equal(W.map((w) => w.id).join(""), "abcd"); });
test("every option has a label", () => assert.ok(Object.values(SORTS).every(Boolean)));
