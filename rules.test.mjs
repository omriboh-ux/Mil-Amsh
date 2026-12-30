// בדיקות לכללי האבטחה מול אמולטור Firestore:  npm run test:rules
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, getDoc, setDoc, updateDoc, getDocs, collection, serverTimestamp, deleteDoc, writeBatch, query, limit,
} from "firebase/firestore";
import { ownerRules } from "../scripts/lib.mjs";

const OWNER = "owner@example.com";
const T = "t".repeat(24);  // קישור של עובד
const K = "k".repeat(24);  // קישור של כוח אדם
const A = "a".repeat(24);  // קישור אישור הגעה
const W = "w1";
let env;

before(async () => {
  const rules = ownerRules(readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), [OWNER]);
  env = await initializeTestEnvironment({
    projectId: "demo-miluim-rules",
    firestore: { rules, host: "127.0.0.1", port: 8080 },
  });
});
after(() => env.cleanup());
beforeEach(() => env.clearFirestore());

const as = (email, verified = true) => env.authenticatedContext(email.replace(/\W/g, ""), { email, email_verified: verified }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const owner = () => as(OWNER);
const ts = () => serverTimestamp();

async function seed() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "workers", W), { name: "שגיב בולקין", role: "טלסים", note: "", days: {} });
    await setDoc(doc(db, "private", W), { personalNumber: "1234567", phone: "972501234567", inviteToken: T });
    await setDoc(doc(db, "settings", "main"), { teams: [] });
    await setDoc(doc(db, "config", "messaging"), { recipients: [] });
    await setDoc(doc(db, "outbox", "m1"), { to: "972500000000", text: "x", status: "ready" });
    await setDoc(doc(db, "hrRequests", "r1"), { status: "new", key: K });
    await setDoc(doc(db, "access", "viewer@example.com"), { role: "viewer" });
    await setDoc(doc(db, "access", "editor@example.com"), { role: "editor" });
    await setDoc(doc(db, "access", "admin@example.com"), { role: "admin" });
    await setDoc(doc(db, "links", T), { workerId: W, first: "שגיב", last: "בולקין", days: [], locked: false, syncedSubAt: null });
    await setDoc(doc(db, "linkPriv", T), { pn: "", phone: "", at: new Date(0) });
    await setDoc(doc(db, "hrLinks", K), { items: [{ name: "שגיב", personalNumber: "1234567" }], status: "open", count: 1 });
    await setDoc(doc(db, "arrivals", A), { first: "שגיב", active: true, workerId: W });
    await setDoc(doc(db, "reports", "rep1"), { title: "דוח", createdAt: new Date() });
  });
}

test("בלי חשבון: שום רשימה ושום נתון פרטי, רק המסמך של הקישור עצמו", async () => {
  await seed();
  const db = anon();
  for (const [c, id] of [["workers", W], ["private", W], ["settings", "main"], ["config", "messaging"], ["outbox", "m1"],
    ["hrRequests", "r1"], ["access", "viewer@example.com"], ["ownerCheck", "me"], ["linkPriv", T]]) {
    await assertFails(getDoc(doc(db, c, id)), `${c}`);
  }
  for (const c of ["workers", "links", "linkPriv", "hrLinks", "arrivals", "reports", "access"]) {
    await assertFails(getDocs(query(collection(db, c), limit(5))), `list ${c}`);
  }
  await assertSucceeds(getDoc(doc(db, "links", T)));
  await assertSucceeds(getDoc(doc(db, "hrLinks", K)));
  await assertSucceeds(getDoc(doc(db, "arrivals", A)));
  await assertSucceeds(getDoc(doc(db, "reports", "rep1")));
  await assertFails(getDoc(doc(db, "links", "short")));
  await assertFails(setDoc(doc(db, "links", "x".repeat(24)), { workerId: W }));
  await assertFails(setDoc(doc(db, "workers", "w9"), { name: "מישהו", role: "טלסים", days: {} }));
  await assertFails(setDoc(doc(db, "outbox", "m9"), { to: "1", text: "x" }));
});

test("הבעלים: נכנס לבדיקת הבעלים, ומנהל את רשימת המיילים", async () => {
  await seed();
  const db = owner();
  await assertSucceeds(getDoc(doc(db, "ownerCheck", "me")));
  await assertSucceeds(getDocs(collection(db, "access")));
  await assertSucceeds(setDoc(doc(db, "access", "avraham@example.com"), { role: "viewer", name: "אברהם", addedAt: ts(), addedBy: OWNER }));
  await assertSucceeds(updateDoc(doc(db, "access", "avraham@example.com"), { role: "editor", invitedAt: ts() }));
  await assertSucceeds(deleteDoc(doc(db, "access", "avraham@example.com")));
  await assertFails(setDoc(doc(db, "access", "Avraham@example.com"), { role: "viewer" }), "מייל באותיות גדולות");
  await assertFails(setDoc(doc(db, "access", "not-an-email"), { role: "viewer" }));
  await assertFails(setDoc(doc(db, "access", "x@example.com"), { role: "owner" }), "תפקיד לא קיים");
  await assertFails(setDoc(doc(db, "access", "x@example.com"), { role: "viewer", isOwner: true }), "שדה נוסף");
  await assertSucceeds(getDoc(doc(db, "private", W)));
  await assertSucceeds(getDocs(collection(db, "linkPriv")));
  // אותו מייל בלי אימות, או מייל דומה: לא בעלים
  await assertFails(getDoc(doc(as(OWNER, false), "ownerCheck", "me")));
  await assertFails(getDoc(doc(as("owner@example.com.evil.com"), "ownerCheck", "me")));
  await assertFails(getDoc(doc(as("xowner@example.com"), "workers", W)));
});

test("מייל שלא נוסף: אין גישה לכלום, ואין דרך להוסיף את עצמו", async () => {
  await seed();
  const db = as("stranger@example.com");
  await assertSucceeds(getDoc(doc(db, "access", "stranger@example.com"))); // רק כדי לדעת שאין לו גישה
  await assertFails(getDoc(doc(db, "access", "viewer@example.com")));
  await assertFails(setDoc(doc(db, "access", "stranger@example.com"), { role: "admin" }));
  await assertFails(getDoc(doc(db, "ownerCheck", "me")));
  await assertFails(getDoc(doc(db, "workers", W)));
  await assertFails(getDoc(doc(db, "settings", "main")));
  await assertFails(getDocs(collection(db, "reports")));
});

test("צפייה: רואה את הלוח, בלי מספרים אישיים וטלפונים, ולא משנה כלום", async () => {
  await seed();
  const db = as("viewer@example.com");
  await assertSucceeds(getDocs(collection(db, "workers")));
  await assertSucceeds(getDoc(doc(db, "settings", "main")));
  await assertSucceeds(getDocs(collection(db, "reports")));
  await assertFails(getDoc(doc(db, "private", W)));
  await assertFails(getDocs(collection(db, "linkPriv")));
  await assertFails(getDocs(collection(db, "links")));
  await assertFails(getDoc(doc(db, "config", "messaging")));
  await assertFails(getDoc(doc(db, "outbox", "m1")));
  await assertFails(getDoc(doc(db, "ownerCheck", "me")));
  await assertFails(updateDoc(doc(db, "workers", W), { note: "x" }));
  await assertFails(setDoc(doc(db, "reports", "r2"), { createdAt: ts() }));
  await assertFails(setDoc(doc(db, "access", "viewer@example.com"), { role: "admin" }), "לא משדרג את עצמו");
});

test("עריכה: משבץ ימים, לא נוגע בפלואו, בהודעות ובמספרים האישיים", async () => {
  await seed();
  const db = as("editor@example.com");
  await assertSucceeds(updateDoc(doc(db, "workers", W), { "days.2026-12-20": { s: "come", src: "admin" }, note: "הערה" }));
  await assertFails(updateDoc(doc(db, "workers", W), { flow: { hrOkAt: ts() } }));
  await assertFails(updateDoc(doc(db, "workers", W), { submittedAt: ts() }));
  await assertFails(deleteDoc(doc(db, "workers", W)));
  await assertFails(getDoc(doc(db, "private", W)));
  await assertFails(getDoc(doc(db, "outbox", "m1")));
  await assertFails(getDocs(collection(db, "hrLinks")));
  await assertSucceeds(setDoc(doc(db, "reports", "r2"), { title: "דוח", createdAt: ts() }));
  await assertFails(setDoc(doc(db, "access", "editor@example.com"), { role: "admin" }));
});

test("מנהל/ת לפי מייל: הכל חוץ מניהול ההרשאות", async () => {
  await seed();
  const db = as("admin@example.com");
  await assertSucceeds(getDoc(doc(db, "private", W)));
  await assertSucceeds(updateDoc(doc(db, "outbox", "m1"), { status: "sent" }));
  await assertSucceeds(updateDoc(doc(db, "workers", W), { flow: { approvedAt: ts() } }));
  await assertSucceeds(setDoc(doc(db, "links", "n".repeat(24)), { workerId: W }));
  await assertSucceeds(getDocs(collection(db, "linkPriv")));
  await assertFails(getDoc(doc(db, "ownerCheck", "me")));
  await assertFails(getDocs(collection(db, "access")));
  await assertFails(setDoc(doc(db, "access", "new@example.com"), { role: "viewer" }));
  await assertFails(deleteDoc(doc(db, "access", "viewer@example.com")));
});

// העובד: כותב מספר אישי וטלפון (בלי לקרוא), ושולח את הימים רק יחד עם המספר הנכון
const me = (pn = "1234567", phone = "972501234567") => ({ pn, phone, at: ts() });
const sub = (count, extra = {}) => ({ first: "שגיב", last: "בולקין", days: ["2026-12-20"], note: "", at: ts(), count, ...extra });
// דף הניהול קלט את השליחה (כמו בסנכרון)
const taken = () => env.withSecurityRulesDisabled(async (ctx) => {
  const r = doc(ctx.firestore(), "links", T);
  await updateDoc(r, { syncedSubAt: (await getDoc(r)).data().sub.at });
});
function submit(db, pn, s) {
  const b = writeBatch(db);
  b.update(doc(db, "linkPriv", T), me(pn));
  b.update(doc(db, "links", T), { sub: s });
  return b.commit();
}

test("קישור העובד: בלי מספר אישי נכון אין שליחה, ואי אפשר לקרוא את המספר", async () => {
  await seed();
  const db = anon();
  await assertFails(getDoc(doc(db, "linkPriv", T)));
  await assertFails(updateDoc(doc(db, "linkPriv", T), me("12ab")), "מספר אישי לא תקין");
  await assertFails(updateDoc(doc(db, "linkPriv", T), me("1234567", "123")), "טלפון לא תקין");
  await assertFails(updateDoc(doc(db, "linkPriv", T), { ...me(), extra: 1 }));
  await assertFails(updateDoc(doc(db, "linkPriv", T), { pn: "1234567", phone: "972501234567", at: new Date() }), "זמן מזויף");
  await assertSucceeds(updateDoc(doc(db, "linkPriv", T), me())); // פעם ראשונה: המספר נרשם
  await assertFails(updateDoc(doc(db, "linkPriv", T), me("7654321")), "מספר אחר");
  await assertSucceeds(updateDoc(doc(db, "linkPriv", T), me("1234567", "972509999999")));
  await assertFails(updateDoc(doc(db, "links", T), { sub: sub(1) }), "בלי המספר באותה פעולה");
  await assertFails(submit(db, "7654321", sub(1)), "מספר שגוי");
  await assertSucceeds(submit(db, "1234567", sub(1)));
  await assertFails(submit(db, "1234567", sub(2)), "שליחה שנייה לפני שדף הניהול קלט את הראשונה");
  await taken();
  await assertFails(submit(db, "1234567", sub(1)), "המונה חייב לעלות");
  await assertSucceeds(submit(db, "1234567", sub(2)));
  await taken();
  await assertFails(submit(db, "1234567", sub(3, { phone: "1" })), "שדה נוסף");
  await assertFails(submit(db, "1234567", sub(3, { days: Array(63).fill("2026-12-20") })), "יותר מדי ימים");
  await assertFails(submit(db, "1234567", sub(3, { first: "" })));
  await assertFails(submit(db, "1234567", sub(3, { at: new Date() })), "זמן מזויף");
  // העובד לא משנה שום דבר אחר בדף שלו
  const b = writeBatch(db);
  b.update(doc(db, "linkPriv", T), me());
  b.update(doc(db, "links", T), { sub: sub(3), locked: false, days: ["2026-12-25"] });
  await assertFails(b.commit());
  await assertFails(deleteDoc(doc(db, "links", T)));
});

test("קישור העובד: אחרי שהמנהל נעל, אין שליחה", async () => {
  await seed();
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), "links", T), { locked: true }));
  await assertFails(submit(anon(), "1234567", sub(1)));
});

test("כוח אדם: רק לחיצה אחת על קיבלתי, בלי לשנות את הרשימה", async () => {
  await seed();
  const db = anon();
  await assertFails(updateDoc(doc(db, "hrLinks", K), { status: "confirmed", confirmedAt: ts(), items: [] }));
  await assertFails(updateDoc(doc(db, "hrLinks", K), { status: "cancelled", confirmedAt: ts() }));
  await assertFails(updateDoc(doc(db, "hrLinks", K), { status: "confirmed", confirmedAt: new Date() }));
  await assertSucceeds(updateDoc(doc(db, "hrLinks", K), { status: "confirmed", confirmedAt: ts() }));
  await assertFails(updateDoc(doc(db, "hrLinks", K), { status: "confirmed", confirmedAt: ts() }), "פעם שנייה");
  await assertFails(deleteDoc(doc(db, "hrLinks", K)));
});

test("דף אישור זימונים: כוח אדם רק מסמנים אישרתי לחייל אחד, בלי לשנות את הדף", async () => {
  await seed();
  const H = "h".repeat(24);
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "hrBoards", H), {
    from: "2026-12-20", to: "2026-12-31", ids: ["w1", "w2"], acks: {},
    items: [{ id: "w1", name: "שגיב", pn: "1234567", days: ["2026-12-21"], rev: 1 }, { id: "w2", name: "דנה", pn: "7654321", days: ["2026-12-22"], rev: 1 }],
  }));
  const db = anon();
  await assertSucceeds(getDoc(doc(db, "hrBoards", H)));
  await assertFails(getDocs(collection(db, "hrBoards")), "אין רשימה של כל הדפים");
  await assertFails(getDoc(doc(db, "hrBoards", "short")));
  const okFor = (id, rev, extra = {}) => ({ [`acks.${id}`]: { rev, at: ts() }, lastAck: { id, rev, at: ts() }, ...extra });
  await assertSucceeds(updateDoc(doc(db, "hrBoards", H), okFor("w1", 1)));
  await assertSucceeds(updateDoc(doc(db, "hrBoards", H), okFor("w1", 2)), "אישור מחדש אחרי שינוי");
  await assertFails(updateDoc(doc(db, "hrBoards", H), okFor("w9", 1)), "חייל שלא בדף");
  await assertFails(updateDoc(doc(db, "hrBoards", H), { "acks.w2": { rev: 1, at: ts() } }), "בלי lastAck");
  await assertFails(updateDoc(doc(db, "hrBoards", H), { "acks.w2": { rev: 1, at: new Date() }, lastAck: { id: "w2", rev: 1, at: new Date() } }), "זמן מזויף");
  await assertFails(updateDoc(doc(db, "hrBoards", H), { "acks.w2": { rev: 1, at: ts(), by: "x" }, lastAck: { id: "w2", rev: 1, at: ts() } }), "שדה נוסף");
  await assertFails(updateDoc(doc(db, "hrBoards", H), { "acks.w2": { rev: 1, at: ts() }, lastAck: { id: "w1", rev: 1, at: ts() } }), "מזהה אחר");
  await assertFails(updateDoc(doc(db, "hrBoards", H), okFor("w2", 1, { "acks.w1": { rev: 3, at: ts() } })), "שני חיילים בבת אחת");
  await assertFails(updateDoc(doc(db, "hrBoards", H), okFor("w2", 1, { to: "2027-12-31" })), "שינוי בדף");
  await assertSucceeds(updateDoc(doc(db, "hrBoards", H), okFor("w2", 1)));
  await assertFails(updateDoc(doc(db, "hrBoards", H), { items: [] }));
  await assertFails(updateDoc(doc(db, "hrBoards", H), { acks: {} }), "מחיקת אישורים");
  // 2.6.4: אישור של יום בודד, ושל כמה ימים של אותו חייל בכתיבה אחת
  const dayFor = (id, days, extra = {}) => ({ ...Object.fromEntries(days.map(([k, ok]) => [`acks.${id}.d.${k}`, { ok, at: ts() }])), lastAck: { id, at: ts() }, ...extra });
  await assertSucceeds(updateDoc(doc(db, "hrBoards", H), dayFor("w1", [["2026-12-21", true]])), "אישור יום");
  await assertSucceeds(updateDoc(doc(db, "hrBoards", H), dayFor("w1", [["2026-12-21", false]])), "ביטול יום");
  await assertSucceeds(updateDoc(doc(db, "hrBoards", H), dayFor("w2", [["2026-12-22", true], ["2026-12-23", true]])), "כמה ימים של חייל אחד");
  await assertFails(updateDoc(doc(db, "hrBoards", H), dayFor("w9", [["2026-12-21", true]])), "חייל שלא בדף");
  await assertFails(updateDoc(doc(db, "hrBoards", H), dayFor("w1", [["2026-12-21", true]], { "acks.w2.d.2026-12-22": { ok: true, at: ts() } })), "שני חיילים בבת אחת");
  await assertFails(updateDoc(doc(db, "hrBoards", H), dayFor("w1", [["2026-12-21", true]], { "acks.w1.rev": 9 })), "שדה אחר בתוך האישור");
  await assertFails(updateDoc(doc(db, "hrBoards", H), dayFor("w1", [["2026-12-21", true]], { items: [] })), "שינוי בדף");
  await assertFails(updateDoc(doc(db, "hrBoards", H), { "acks.w1.d.2026-12-24": { ok: true, at: ts() }, lastAck: { id: "w1", at: new Date() } }), "זמן מזויף");
  await assertFails(deleteDoc(doc(db, "hrBoards", H)));
  await assertFails(setDoc(doc(db, "hrBoards", "x".repeat(24)), { from: "a", ids: [], acks: {} }));
  await assertFails(getDoc(doc(as("viewer@example.com"), "hrBoards", "z".repeat(24))).then(() => getDocs(collection(as("viewer@example.com"), "hrBoards"))), "צפייה לא רואה את הרשימה");
  await assertSucceeds(getDocs(collection(owner(), "hrBoards")));
  await assertSucceeds(updateDoc(doc(owner(), "hrBoards", H), { items: [], ids: [] }));
});

test("אישור הגעה: פעם אחת, ורק לזימון שעדיין בתוקף", async () => {
  await seed();
  const db = anon();
  await assertFails(updateDoc(doc(db, "arrivals", A), { arrivalAt: ts(), active: true, first: "x" }));
  await assertSucceeds(updateDoc(doc(db, "arrivals", A), { arrivalAt: ts() }));
  await assertFails(updateDoc(doc(db, "arrivals", A), { arrivalAt: ts() }), "פעם שנייה");
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), "arrivals", A), { first: "שגיב", active: false }));
  await assertFails(updateDoc(doc(db, "arrivals", A), { arrivalAt: ts() }), "זימון שהוחלף");
});
