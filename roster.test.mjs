// הודעה למפקד: מי מזומן בשבוע הקרוב, שורה לכל אדם ויום
import test from "node:test";
import assert from "node:assert/strict";
import { rosterMessage, rosterRows } from "../public/js/templates.js";

const people = [
  { name: "דנה לוי", days: ["2026-12-16", "2026-12-15", "2026-12-25"] },
  { name: "אבי כהן", days: ["2026-12-16", "2026-12-14"] },
];
test("only days inside the week, one line per person and day, by date", () => {
  const { text, rows, people: n } = rosterMessage(people, { from: "2026-12-15", to: "2026-12-21", toName: "אברהם", signature: "עמרי" });
  assert.equal(rows.length, 3);
  assert.equal(n, 2);
  assert.match(text, /^שלום אברהם,/);
  assert.match(text, /דנה לוי · יום שלישי 15\/12\/2026\n\nאבי כהן · יום רביעי 16\/12\/2026\nדנה לוי · יום רביעי 16\/12\/2026/);
  assert.match(text, /\(2 אנשים, 3 ימים\)/);
  assert.match(text, /כוח אדם אישרו/);
  assert.match(text, /עמרי$/);
  assert.doesNotMatch(text, /25\/12|14\/12|–/);
});
test("sorted by name when asked", () => {
  const rows = rosterRows(people, "2026-12-15", "2026-12-21", "name");
  assert.deepEqual(rows.map((r) => r.name + r.k), ["אבי כהן2026-12-16", "דנה לוי2026-12-15", "דנה לוי2026-12-16"]);
});
test("empty week says so, no recipient reads naturally", () => {
  const { text, rows } = rosterMessage(people, { from: "2027-01-01", to: "2027-01-07" });
  assert.equal(rows.length, 0);
  assert.match(text, /^שלום,/);
  assert.match(text, /אין אף אחד מזומן/);
});
test("says where the days come from", () => {
  assert.match(rosterMessage(people, { from: "2026-12-15", to: "2026-12-21" }).text, /שהם הזינו בעצמם/);
  assert.match(rosterMessage(people, { from: "2026-12-15", to: "2026-12-21", onlyWorker: false }).text, /שמסומנים במערכת/);
});
test("an empty line between days, and between people when sorted by name", () => {
  const { text } = rosterMessage(people, { from: "2026-12-15", to: "2026-12-21", by: "name" });
  assert.match(text, /אבי כהן · יום רביעי 16\/12\/2026\n\nדנה לוי · יום שלישי 15\/12\/2026\nדנה לוי · יום רביעי 16\/12\/2026/);
  const { text: t2 } = rosterMessage([{ name: "א", days: ["2026-12-15"] }, { name: "ב", days: ["2026-12-15"] }, { name: "ג", days: ["2026-12-16"] }], { from: "2026-12-15", to: "2026-12-21" });
  assert.match(t2, /א · יום שלישי 15\/12\/2026\nב · יום שלישי 15\/12\/2026\n\nג · יום רביעי 16\/12\/2026/);
  assert.doesNotMatch(t2, /\n\n\n/);
});
test("weekly message to HR: next week Sunday to Saturday, grouped by day with name and personal number", async () => {
  const { hrWeekMessage } = await import("../public/js/templates.js");
  const ppl = [
    { name: "דנה לוי", pn: "1234567", days: ["2027-01-04", "2027-01-03", "2027-01-12"] },
    { name: "אבי כהן", pn: "7654321", days: ["2027-01-04"] },
    { name: "בלי ימים", pn: "1", days: ["2027-01-20"] },
  ];
  const r = hrWeekMessage(ppl, { from: "2027-01-03", to: "2027-01-09", toName: "משאבי אנוש", signature: "עמרי" });
  assert.equal(r.people, 2);
  assert.equal(r.days, 3);
  assert.match(r.text, /^שלום משאבי אנוש,/);
  assert.match(r.text, /לשבוע הבא, יום ראשון 3\/1\/2027 עד שבת 9\/1\/2027 \(2 חיילים, 3 ימים\)/);
  assert.match(r.text, /יום ראשון 3\/1\/2027 \(1\):\n• דנה לוי · מ\.א\. 1234567\n\nיום שני 4\/1\/2027 \(2\):\n• אבי כהן · מ\.א\. 7654321\n• דנה לוי · מ\.א\. 1234567/);
  assert.doesNotMatch(r.text, /12\/1|בלי ימים/);
  assert.match(r.text, /עמרי$/);
  assert.match(hrWeekMessage([], { from: "2027-01-03", to: "2027-01-09" }).text, /אין אף אחד מזומן/);
});
