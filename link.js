// הגישה של דף העובד למסד הנתונים, דרך הקישור האישי בלבד (links/{t}).
// העובד קורא רק את הקישור שלו (שם, ימים, מצב), ושומר רק את הסימון שלו.
// המספר האישי והטלפון נכתבים ל־linkPriv/{t}, שהעובד לא יכול לקרוא. כללי האבטחה מקבלים את הכתיבה
// רק אם המספר האישי תואם את מה שכבר רשום, ולכן גם השמירה של הימים עוברת רק עם המספר הנכון.
import {
  doc, getDoc, writeBatch, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { db } from "./common.js";
import { israelNow, addDays } from "./text.js";

export class LinkError extends Error {}
const BAD_LINK = "הקישור לא תקין או שהוחלף בקישור חדש. פנו למפקד לקבלת קישור.";
const WRONG_PN = "המספר האישי לא תואם את הרשום אצלנו. אם יש טעות, פנו למפקד.";
const LOCKED = "הימים כבר נשלחו. לשינוי צריך קישור לעריכה מהמפקד.";
const ms = (ts) => (ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0);
const denied = (e) => e?.code === "permission-denied" || /permission/i.test(String(e?.message || ""));

export async function linkPeek(t) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(String(t || ""))) throw new LinkError(BAD_LINK);
  let s;
  try {
    s = await getDoc(doc(db, "links", t));
  } catch (e) {
    if (denied(e)) throw new LinkError(BAD_LINK);
    throw e;
  }
  if (!s.exists()) throw new LinkError(BAD_LINK);
  return s.data();
}

// מה שמוצג לעובד: הסימון האחרון שלו, גם אם המנהל עוד לא פתח את דף הניהול מאז
export function viewOf(L, now = new Date()) {
  const from = israelNow(now).key;
  const n = Math.min(62, Math.max(7, Number(L.windowDays) || 31));
  const pending = !!(L.sub?.at && ms(L.sub.at) > ms(L.syncedSubAt));
  const src = pending ? L.sub : L;
  return {
    name: L.name || "", first: L.first || "", last: L.last || "", team: L.team || "",
    days: (Array.isArray(src.days) ? src.days : []).filter((k) => k >= from).sort(),
    note: String(src.note || ""),
    submittedAt: pending ? ms(L.sub.at) : ms(L.submittedAt),
    window: { from, to: addDays(from, n - 1) },
    pending, locked: !!L.locked || pending, reopened: !L.locked && !pending && !!L.reopened, approved: !!L.approved, hrOk: !!L.hrOk, arrival: !!L.arrival,
    hours: L.hours || "", parking: L.parking || "", signature: L.signature || "",
  };
}

function privWrite(b, t, me) {
  b.update(doc(db, "linkPriv", t), { pn: me.pn, phone: me.phone, at: serverTimestamp() });
}

// כניסה: בודק שהמספר האישי נכון (הכתיבה נדחית אם לא)
export async function linkOpen(t, me) {
  await linkPeek(t);
  const b = writeBatch(db);
  privWrite(b, t, me);
  try {
    await b.commit();
  } catch (e) {
    if (denied(e)) throw new LinkError(WRONG_PN);
    throw e;
  }
  return viewOf(await linkPeek(t));
}

// שליחת הימים
export async function linkSave(t, me, days, note) {
  const L = await linkPeek(t);
  if (L.locked) throw new LinkError(LOCKED);
  const { from, to } = viewOf(L).window;
  const picked = [...new Set(days)].filter((k) => k >= from && k <= to).sort();
  const b = writeBatch(db);
  privWrite(b, t, me);
  b.update(doc(db, "links", t), {
    sub: {
      first: me.first.slice(0, 30), last: me.last.slice(0, 30), days: picked.slice(0, 62),
      note: String(note || "").slice(0, 500), at: serverTimestamp(), count: (L.sub?.count || 0) + 1,
    },
  });
  try {
    await b.commit();
  } catch (e) {
    if (denied(e)) {
      const again = await linkPeek(t);
      throw new LinkError(again.locked ? LOCKED : WRONG_PN);
    }
    throw e;
  }
  return viewOf(await linkPeek(t));
}
