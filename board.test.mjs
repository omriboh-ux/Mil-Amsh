// דף אישור הזימונים לכוח אדם: כל הימים שהחיילים סימנו, ואישור של כל יום בנפרד (2.6.4)
import test from "node:test";
import assert from "node:assert/strict";
import { boardItems, itemState, itemView, dayOk, boardProgress, workerBoardState, latestEvents, defaultRange } from "../public/js/board.js";

const T = "2026-12-20";
const B = { from: "2026-12-20", to: "2026-12-31" };
const pnOf = (w) => w.pn;
const live = (w) => Object.keys(w.days || {}).filter((k) => w.days[k].s === "come");
const W = (id, days, ok = {}) => ({ id, name: `חייל ${id}`, pn: `100${id}`, days: Object.fromEntries(days.map((k) => [k, { s: "come", ...(ok[k] ? { hrOk: true, hrOkAt: ok[k] } : {}) }])) });
const step = (b, workers, t = T) => ({ ...b, items: boardItems(b, workers, pnOf, t, live) });
// כוח אדם לוחצים על תאריך
const tap = (b, id, k, ok = true, at = 100) => {
  const a = { ...(b.acks || {}) };
  a[id] = { ...(a[id] || {}), d: { ...((a[id] || {}).d || {}), [k]: { ok, at } } };
  return { ...b, acks: a };
};
const it = (b, id) => b.items.find((x) => x.id === id);

test("every soldier with days he marked in the range, no need to send each one to HR first", () => {
  const b = step(B, [W("a", ["2026-12-21", "2026-12-22", "2027-01-05"]), W("b", ["2027-01-03"]), { id: "c", name: "בלי ימים", days: {} }]);
  assert.deepEqual(b.items.map((x) => x.id), ["a"]);
  assert.deepEqual(it(b, "a").days, ["2026-12-21", "2026-12-22"]);
  assert.equal(it(b, "a").pn, "100a");
  assert.equal(itemState(it(b, "a"), b.acks), "new");
  assert.equal(boardProgress(b).days, 2);
  assert.equal(boardProgress(b).daysOk, 0);
});

test("tapping a date approves only that day; tapping again undoes it", () => {
  const ws = [W("a", ["2026-12-21", "2026-12-22"])];
  let b = step(B, ws);
  b = tap(b, "a", "2026-12-21");
  assert.equal(dayOk(it(b, "a"), "2026-12-21", b.acks), true);
  assert.equal(dayOk(it(b, "a"), "2026-12-22", b.acks), false);
  assert.equal(itemState(it(b, "a"), b.acks), "partial");
  assert.deepEqual(itemView(it(b, "a"), b.acks), { ok: ["2026-12-21"], wait: ["2026-12-22"], gone: [] });
  b = tap(b, "a", "2026-12-22", true, 101);
  assert.equal(itemState(it(b, "a"), b.acks), "ok");
  assert.equal(boardProgress(b).daysOk, 2);
  b = tap(b, "a", "2026-12-22", false, 102);
  assert.equal(itemState(it(b, "a"), b.acks), "partial");
  // אחרי עדכון של דף הניהול המצב נשמר
  b = step(b, ws);
  assert.deepEqual(it(b, "a").ok, ["2026-12-21"]);
  assert.equal(itemState(it(b, "a"), b.acks), "partial");
});

test("days approved before (on another page, or the old 'קיבלתי' link) show approved with no new tap", () => {
  const b = step(B, [W("a", ["2026-12-21", "2026-12-22"], { "2026-12-21": 50 })]);
  assert.deepEqual(it(b, "a").ok, ["2026-12-21"]);
  assert.equal(itemState(it(b, "a"), b.acks), "partial");
  const w0 = W("b", ["2026-12-23"]);
  w0.days["2026-12-23"].hrOk = true; // סימון ישן, בלי זמן
  assert.deepEqual(step(B, [w0]).items[0].ok, ["2026-12-23"]);
});

test("the latest tap wins between this page and another page", () => {
  let b = step(B, [W("a", ["2026-12-21"])]);
  b = tap(b, "a", "2026-12-21", true, 100);
  // דף אחר ביטל מאוחר יותר (נשמר אצל החייל בלי hrOk, עם זמן חדש יותר)
  const w = W("a", ["2026-12-21"]);
  w.days["2026-12-21"].hrOkAt = 200;
  b = step(b, [w]);
  assert.equal(itemState(it(b, "a"), b.acks), "new");
  // ולחיצה חדשה יותר בדף הזה מאשרת שוב
  b = tap(b, "a", "2026-12-21", true, 300);
  assert.equal(itemState(it(b, "a"), b.acks), "ok");
  assert.deepEqual(latestEvents([b], "a"), { "2026-12-21": { ok: true, ms: 300 } });
});

test("an approved day that was removed shows struck out until HR mark it as seen", () => {
  let b = step(B, [W("a", ["2026-12-21", "2026-12-22"])]);
  b = tap(tap(b, "a", "2026-12-21"), "a", "2026-12-22");
  b = step(b, [W("a", ["2026-12-22", "2026-12-24"])]);
  const x = it(b, "a");
  assert.deepEqual(x.days, ["2026-12-22", "2026-12-24"]);
  assert.deepEqual(x.gone, ["2026-12-21"]);
  assert.equal(itemState(x, b.acks), "changed");
  assert.deepEqual(itemView(x, b.acks), { ok: ["2026-12-22"], wait: ["2026-12-24"], gone: ["2026-12-21"] });
  b = tap(b, "a", "2026-12-21", false, 150); // ראיתי
  b = tap(b, "a", "2026-12-24", true, 151);
  assert.equal(itemState(it(b, "a"), b.acks), "ok");
  b = step(b, [W("a", ["2026-12-22", "2026-12-24"])]);
  assert.deepEqual(it(b, "a").gone, []);
});

test("all days removed after HR approved: cancelled until seen, then off the page", () => {
  let b = step(B, [W("a", ["2026-12-21"])]);
  b = tap(b, "a", "2026-12-21");
  b = step(b, [W("a", [])]);
  assert.deepEqual(it(b, "a").was, ["2026-12-21"]);
  assert.equal(itemState(it(b, "a"), b.acks), "cancel");
  b = tap(b, "a", "2026-12-21", false, 200);
  assert.equal(itemState(it(b, "a"), b.acks), "cancelOk");
  b = step(b, [W("a", [])]);
  assert.equal(b.items.length, 0);
});

test("a soldier HR never approved simply disappears when his days go away", () => {
  let b = step(B, [W("a", ["2026-12-21"])]);
  b = step(b, [W("a", [])]);
  assert.equal(b.items.length, 0);
});

test("past days: approved ones stay, unapproved ones drop off", () => {
  let b = step(B, [W("a", ["2026-12-20", "2026-12-21", "2026-12-23"])]);
  b = tap(b, "a", "2026-12-20");
  b = step(b, [W("a", ["2026-12-20", "2026-12-21", "2026-12-23"])], "2026-12-22");
  assert.deepEqual(it(b, "a").days, ["2026-12-20", "2026-12-23"]);
});

test("a whole-soldier approval from the previous version still counts for every day", () => {
  // דף מגרסה 2.6.x: שורה עם acked ו־rev, ואישור { rev, at }
  const old = { ...B, items: [{ id: "a", name: "א", pn: "1", days: ["2026-12-21", "2026-12-22"], acked: null, rev: 1, gone: [], added: [] }], acks: { a: { rev: 1, at: 100 } } };
  assert.equal(itemState(old.items[0], old.acks), "ok");
  let b = step(old, [W("a", ["2026-12-21", "2026-12-22"])]);
  assert.deepEqual(it(b, "a").ok, ["2026-12-21", "2026-12-22"]);
  assert.deepEqual(latestEvents([old], "a"), { "2026-12-21": { ok: true, ms: 100 }, "2026-12-22": { ok: true, ms: 100 } });
  // לחיצה חדשה על יום מבטלת רק אותו
  b = tap(b, "a", "2026-12-22", false, 200);
  assert.deepEqual(itemView(it(b, "a"), b.acks).ok, ["2026-12-21"]);
  // שורה ישנה שהשתנתה אחרי אישור: מה שאושר קודם (acked) נשאר מאושר
  const old2 = { ...B, items: [{ id: "a", name: "א", pn: "1", days: ["2026-12-21", "2026-12-23"], acked: ["2026-12-21"], rev: 2, gone: [], added: ["2026-12-23"] }], acks: { a: { rev: 1, at: 100 } } };
  const b2 = step(old2, [W("a", ["2026-12-21", "2026-12-23"])]);
  assert.deepEqual(it(b2, "a").ok, ["2026-12-21"]);
});

test("admin page summary: waiting while any day is not approved", () => {
  let b = step(B, [W("a", ["2026-12-21", "2026-12-22"])]);
  assert.equal(workerBoardState([b], "a", T).st, "wait");
  b = tap(b, "a", "2026-12-21");
  assert.deepEqual(workerBoardState([b], "a", T), { st: "wait", days: ["2026-12-21"] });
  b = tap(b, "a", "2026-12-22");
  assert.deepEqual(workerBoardState([b], "a", T), { st: "ok", days: ["2026-12-21", "2026-12-22"] });
});

test("default range: today until Saturday of the coming week", () => {
  assert.deepEqual(defaultRange("2026-12-20"), { from: "2026-12-20", to: "2026-12-26" });
  assert.deepEqual(defaultRange("2026-12-17"), { from: "2026-12-17", to: "2026-12-26" });
  assert.deepEqual(defaultRange("2026-12-19"), { from: "2026-12-19", to: "2026-12-26" });
  assert.deepEqual(defaultRange("2026-12-21"), { from: "2026-12-21", to: "2027-01-02" });
});
