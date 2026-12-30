// הודעות עם תאריכים בודדים בלבד (בלי טווחים)
import test from "node:test";
import assert from "node:assert/strict";
import { fmtDayLines, daysBetween, daysVar, fill, DEFAULT_TEMPLATES } from "../public/js/templates.js";

test("each day on its own line, sorted, no duplicates", () => {
  assert.equal(fmtDayLines(["2026-12-22", "2026-12-20", "2026-12-21", "2026-12-20"]),
    "• יום ראשון 20/12/2026\n• יום שני 21/12/2026\n• יום שלישי 22/12/2026");
});
test("consecutive days are never merged into a range", () => {
  const t = fmtDayLines(["2026-12-30", "2026-12-31", "2027-01-01"], "- ");
  assert.equal(t.split("\n").length, 3);
  assert.doesNotMatch(t, /–|עד/);
  assert.match(t, /- יום שישי 1\/1\/2027/);
});
test("bad keys are dropped, empty list is empty", () => {
  assert.equal(fmtDayLines(["x", "", null]), "");
  assert.equal(fmtDayLines(undefined), "");
});
test("old range records expand to every day", () => {
  assert.deepEqual(daysBetween("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(daysBetween("2026-12-30", "2026-12-30"), ["2026-12-30"]);
  assert.deepEqual(daysBetween("2026-12-31", "2026-12-30"), []);
});
test("default summons lists each day on its own line", () => {
  const tpl = DEFAULT_TEMPLATES.summons;
  const text = fill(tpl, { שם: "דני", תאריכים: daysVar(tpl, ["2026-12-21", "2026-12-22"]) });
  assert.match(text, /כוח אדם והמפקד/);
  assert.match(text, /\n• יום שני 21\/12\/2026\n• יום שלישי 22\/12\/2026\n/);
});
test("an old custom template with dates mid-sentence still gets a clean list", () => {
  const tpl = "זימונך אושר לתאריכים {תאריכים}, בין השעות {שעות}";
  const text = fill(tpl, { תאריכים: daysVar(tpl, ["2026-12-21"]), שעות: "9–17" });
  assert.equal(text, "זימונך אושר לתאריכים \n• יום שני 21/12/2026\n, בין השעות 9–17");
});
