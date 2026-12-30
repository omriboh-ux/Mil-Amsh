// הפלואו של השיבוץ. בגרסה החינמית אין שרת, ולכן הלוגיקה רצה כאן, בדף הניהול, כשמנהל/ת מחובר/ת.
//
// 1. מנהל לוחץ "שליחת קישור" -> נוצרת הודעה עם קישור אישי (/?t=...), ונשלחת בלחיצה מהוואטסאפ של המנהל
// 2. העובד נכנס (שם, מ.א., טלפון), מסמן ימים ושולח -> נשמר בקישור שלו (links/{t}.sub)
// 3. דף הניהול קולט את מה שהעובד שלח ומעדכן את הרשומה שלו (applySubmission)
// 4. מנהל לוחץ "אישור ושליחה" -> הודעה לכוח אדם עם קישור אישור (/c/...), והודעה למפקד
// 5. כוח אדם לוחצים "קיבלתי" -> דף הניהול קולט, מסמן, ומכין עדכון למפקד וזימון לעובד (עם קישור /a/...)
// 6. העובד לוחץ "מאשר/ת הגעה" -> דף הניהול קולט ומסמן
// 7. כפתור "הודעות לערב": תזכורת לכל מי שמגיע מחר וסיכום למפקד
// 8. דף אישור זימונים לכוח אדם לטווח ימים (/h/...): כוח אדם מאשרים כל חייל בנפרד, ושינוי אחרי אישור מסומן להם
//
// כל הודעה נכנסת לרשימה "לשליחה" (outbox) עם מזהה קבוע, כך שאותה הודעה לא נוצרת פעמיים.
// ההודעות לא יוצאות לבד: המנהל לוחץ על כל אחת, הוואטסאפ שלו נפתח עם הטקסט, והוא לוחץ שליחה.
import {
  doc, getDoc, getDocs, collection, setDoc, updateDoc, runTransaction, writeBatch, serverTimestamp, deleteField, FieldPath, query, where,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { db, isFixed, SCHEDULE } from "./common.js";
import { boardItems, latestEvents, msOf } from "./board.js";
import { israelNow, addDays, isConfirmed, intlPhone, normPn, cleanName } from "./text.js";
import { template, fill, fmtDate, fmtShort, dayNameOf, firstName, fmtDayLines, daysVar } from "./templates.js";

export const CONFIG_DEFAULTS = {
  hours: "09:00–17:00",
  parking: "חניית הכורכר",
  signature: "המעבדה",
  windowDays: 31,
  summonsAfter: "hr", // hr = הזימון לעובד מוכן אחרי שכוח אדם אישרו. approve = מיד באישור של המנהל
  eveReminder: true,
  recipients: [], // [{ name, phone, hr, cmd, daily }]
};
export const withDefaults = (data) => ({ ...CONFIG_DEFAULTS, ...(data || {}) });

export async function messagingConfig() {
  const snap = await getDoc(doc(db, "config", "messaging"));
  return withDefaults(snap.exists() ? snap.data() : null);
}

// מזהה אקראי לקישורים (24 תווים, 144 ביט)
export function newToken(n = 18) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const short = (id) => String(id).replace(/[^A-Za-z0-9]/g, "").slice(0, 30);
export const recipientsOf = (cfg, role) => (cfg.recipients || [])
  .filter((r) => r && r[role])
  .map((r) => ({ name: String(r.name || "").slice(0, 40), phone: intlPhone(r.phone) }))
  .filter((r) => r.phone);
const today = (now = new Date()) => israelNow(now).key;
const ms = (ts) => (ts && typeof ts.toMillis === "function" ? ts.toMillis() : 0);
const winDays = (cfg) => Math.min(62, Math.max(7, Number(cfg.windowDays) || 31));
export const site = () => location.origin;

// ===== הודעה חדשה ברשימה "לשליחה". מזהה קבוע = לא תיווצר פעמיים =====
export async function queue(id, data, by = "system") {
  const ref = doc(db, "outbox", id);
  return runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (s.exists()) return { id, created: false };
    tx.set(ref, {
      createdBy: by, createdAt: serverTimestamp(), ...data,
      status: data.to ? "ready" : "failed",
      ...(data.to ? {} : { lastError: "אין מספר טלפון" }),
    });
    return { id, created: true };
  });
}

// המנהל לחץ "שליחה בוואטסאפ" על הודעה: מסומנת כנשלחה, וממשיכים בפלואו
export async function markSent(id, by = "") {
  const ref = doc(db, "outbox", id);
  const d = await runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists() || s.data().status === "sent") return null;
    tx.update(ref, { status: "sent", sentAt: serverTimestamp(), sentBy: by, lastError: deleteField() });
    return s.data();
  });
  if (d) await afterSent(d);
  return !!d;
}
export async function markReady(id) {
  await updateDoc(doc(db, "outbox", id), { status: "ready", sentAt: deleteField() });
}
export async function cancelMessage(id) {
  await updateDoc(doc(db, "outbox", id), { status: "cancelled" });
}

async function afterSent(d) {
  const flag = { summons: "sent", eve: "eveSent" }[d.type];
  if (flag && d.workerId && Array.isArray(d.days) && d.days.length) {
    const ref = doc(db, "workers", d.workerId);
    const w = (await getDoc(ref)).data();
    const args = [];
    for (const k of d.days) if (w?.days?.[k]) args.push(new FieldPath("days", k, flag), true);
    if (args.length) await updateDoc(ref, ...args).catch((e) => console.warn("flag", e));
  }
  if (d.type === "hr" && d.hrRequestId) {
    const ref = doc(db, "hrRequests", d.hrRequestId);
    const req = (await getDoc(ref)).data();
    if (!req) return;
    if (req.status === "new") await updateDoc(ref, { status: "sent", sentAt: serverTimestamp() });
    const batch = writeBatch(db);
    let n = 0;
    for (const it of req.items || []) {
      const w = (await getDoc(doc(db, "workers", it.workerId))).data();
      const args = {};
      for (const k of it.days || []) if (w?.days?.[k]) args[`days.${k}.hr`] = true;
      if (Object.keys(args).length) { batch.update(doc(db, "workers", it.workerId), args); n++; }
    }
    if (n) await batch.commit().catch((e) => console.warn("hr flags", e));
  }
}

// ===== הקישור האישי של העובד =====
// מה שהעובד רואה בדף שלו (בלי מספר אישי ובלי טלפון). נשמר ב־links/{t} ומתעדכן מכאן.
export function linkView(w, cfg) {
  const f = w.flow || {};
  const days = Object.keys(w.days || {}).filter((k) => isConfirmed(w.days[k])).sort().slice(-120);
  const [f0, ...l0] = String(w.name || "").trim().split(/\s+/);
  return {
    workerId: w.id,
    name: String(w.name || ""),
    first: String(w.first || f0 || ""),
    last: String(w.last || l0.join(" ") || ""),
    team: String(w.role || ""),
    days,
    note: String(w.note || ""),
    submittedAt: w.submittedAt || null,
    locked: !!w.adminLocked || (!w.editOpen && (!!f.approvedAt || !!w.submittedAt)),
    reopened: !w.adminLocked && !!w.editOpen,
    approved: !!f.approvedAt && !(ms(w.submittedAt) > ms(f.approvedAt)), // שינוי שנשלח אחרי האישור עוד לא אושר
    hrOk: !!f.hrOkAt,
    arrival: !!f.arrivalAt,
    hours: String(cfg.hours || ""),
    parking: String(cfg.parking || ""),
    signature: String(cfg.signature || ""),
    windowDays: winDays(cfg),
  };
}
// השוואה בלי תלות בסדר מפתחות ובסוג של חותמת זמן
function same(a, b) {
  const norm = (v) => {
    if (v === undefined || v === null) return null;
    if (typeof v?.toMillis === "function") return v.toMillis();
    if (Array.isArray(v)) return v.map(norm);
    if (typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]));
    return v;
  };
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

// מחזיר את הקישור האישי (ויוצר אותו אם אין)
export async function ensureLink(workerId, cfg) {
  const pRef = doc(db, "private", workerId);
  const p = (await getDoc(pRef)).data() || {};
  if (p.inviteToken && (await getDoc(doc(db, "links", p.inviteToken))).exists()) return p.inviteToken;
  const w = (await getDoc(doc(db, "workers", workerId))).data();
  if (!w) throw new Error("העובד/ת לא נמצא/ה");
  const t = newToken();
  const b = writeBatch(db);
  b.set(doc(db, "links", t), { ...linkView({ id: workerId, ...w }, cfg), syncedSubAt: null, createdAt: serverTimestamp() });
  b.set(doc(db, "linkPriv", t), { pn: normPn(p.personalNumber), phone: "", at: serverTimestamp() });
  b.set(pRef, { inviteToken: t }, { merge: true });
  await b.commit();
  return t;
}
export const linkUrl = (t) => `${site()}/?t=${t}`;

// מחליף את הקישור האישי בקישור חדש (הישן מפסיק לעבוד)
export async function resetLink(workerId, cfg) {
  const pRef = doc(db, "private", workerId);
  const old = (await getDoc(pRef)).data()?.inviteToken;
  if (old) {
    const b = writeBatch(db);
    b.delete(doc(db, "links", old));
    b.delete(doc(db, "linkPriv", old));
    b.set(pRef, { inviteToken: deleteField() }, { merge: true });
    await b.commit();
  }
  return ensureLink(workerId, cfg);
}

// ===== מה שהעובד שלח מהקישור נכנס לרשומה שלו =====
export async function applySubmission(t, cfg) {
  const lRef = doc(db, "links", t);
  const lpRef = doc(db, "linkPriv", t);
  return runTransaction(db, async (tx) => {
    const ls = await tx.get(lRef);
    if (!ls.exists()) return false;
    const L = ls.data();
    const sub = L.sub;
    if (!sub || !sub.at || ms(L.syncedSubAt) >= ms(sub.at)) return false;
    const wRef = doc(db, "workers", L.workerId);
    const pRef = doc(db, "private", L.workerId);
    const ws = await tx.get(wRef);
    const ps = await tx.get(pRef);
    const lp = (await tx.get(lpRef)).data() || {};
    if (!ws.exists()) { tx.update(lRef, { syncedSubAt: sub.at }); return false; }
    const w = { id: L.workerId, ...ws.data() };
    const p = ps.data() || {};
    if (linkView(w, cfg).locked) {
      // נשלח רגע לפני שהשיבוץ ננעל: לא משנים ימים שכבר אושרו
      tx.update(lRef, { syncedSubAt: sub.at, subIgnored: true });
      return false;
    }
    const from = israelNow(sub.at.toDate()).key;
    const to = addDays(from, winDays(cfg) - 1);
    const picked = [...new Set((Array.isArray(sub.days) ? sub.days : []).map(String))]
      .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k) && k >= from && k <= to);
    const days = { ...(w.days || {}) };
    const sel = new Set(picked);
    for (const k of Object.keys(days)) {
      if (k >= from && k <= to && isConfirmed(days[k]) && !sel.has(k)) delete days[k];
    }
    for (const k of sel) if (!isConfirmed(days[k])) days[k] = { s: "come", src: "worker", at: sub.at };
    const first = cleanName(sub.first) || w.first || "";
    const last = cleanName(sub.last) || w.last || "";
    const name = first && last ? `${first} ${last}` : w.name;
    const upd = {
      name, first, last, note: String(sub.note || "").slice(0, 500), days,
      submittedAt: sub.at, updatedAt: serverTimestamp(), submitCount: (w.submitCount || 0) + 1,
    };
    if (!w.firstSubmittedAt) upd.firstSubmittedAt = sub.at;
    // קישור העריכה משמש לשליחה אחת. שליחה מלפני שהמפקד פתח את העריכה לא סוגרת אותה
    if (w.editOpen && !(w.flow?.editAt && ms(sub.at) < ms(w.flow.editAt))) upd.editOpen = false;
    if (w.name && w.name !== name && !w.nameBefore) upd.nameBefore = w.name;
    tx.update(wRef, upd);
    const priv = { updatedAt: serverTimestamp() };
    const phone = intlPhone(lp.phone);
    if (phone) Object.assign(priv, { phone, phoneSrc: "worker", phoneAt: sub.at });
    const pn = normPn(lp.pn);
    if (pn && !normPn(p.personalNumber)) Object.assign(priv, { personalNumber: pn, pnSrc: "worker", pnAt: sub.at });
    tx.set(pRef, priv, { merge: true });
    tx.update(lRef, { ...linkView({ ...w, ...upd }, cfg), syncedSubAt: sub.at, subIgnored: false });
    return true;
  });
}

// ===== שליחת קישור למילוי =====
export async function invite(ids, cfg, by, now = new Date()) {
  const out = [];
  for (const id of ids) {
    const wRef = doc(db, "workers", id);
    const w = (await getDoc(wRef)).data();
    if (!w) { out.push({ id, ok: false, error: "לא נמצא" }); continue; }
    if (w.onHold) { out.push({ id, name: w.name, ok: false, error: "בהמתנה" }); continue; }
    if (linkView({ id, ...w }, cfg).locked) { out.push({ id, name: w.name, ok: false, error: "הימים כבר נשלחו או אושרו. צריך קישור לעריכת הימים" }); continue; }
    const p = (await getDoc(doc(db, "private", id))).data() || {};
    const phone = intlPhone(p.phone);
    if (!phone) { out.push({ id, name: w.name, ok: false, error: "אין טלפון" }); continue; }
    const t = await ensureLink(id, cfg);
    // לחיצה כפולה לא יוצרת שתי הודעות: לא פעמיים בתוך דקה
    const n = await runTransaction(db, async (tx) => {
      const f = (await tx.get(wRef)).data()?.flow || {};
      if (f.inviteAt && now.getTime() - ms(f.inviteAt) < 60000) return 0;
      const next = (f.inviteCount || 0) + 1;
      tx.update(wRef, { "flow.inviteCount": next, "flow.inviteAt": serverTimestamp(), "flow.inviteOut": `inv_${short(id)}_${next}` });
      return next;
    });
    if (!n) { out.push({ id, name: w.name, ok: false, error: "נוצרה לפני רגע" }); continue; }
    const text = fill(template(cfg, "invite"), {
      שם: firstName(w.name), שם_מלא: w.name, קישור: linkUrl(t), שעות: cfg.hours, חניה: cfg.parking, חתימה: cfg.signature,
    });
    await queue(`inv_${short(id)}_${n}`, { type: "invite", workerId: id, toName: w.name, to: phone, text }, by);
    out.push({ id, name: w.name, ok: true });
  }
  return { results: out };
}

// ===== קישור לעריכה: פותח לעובד את הימים ששלח, ומכין לו הודעה עם הקישור =====
export async function reopenForEdit(id, cfg, by, now = new Date()) {
  const wRef = doc(db, "workers", id);
  const w = (await getDoc(wRef)).data();
  if (!w) throw new Error("העובד/ת לא נמצא/ה");
  if (w.onHold) throw new Error("העובד/ת בהמתנה");
  const p = (await getDoc(doc(db, "private", id))).data() || {};
  const phone = intlPhone(p.phone);
  const t = await ensureLink(id, cfg);
  const n = await runTransaction(db, async (tx) => {
    const cur = (await tx.get(wRef)).data() || {};
    const f = cur.flow || {};
    if (cur.editOpen && f.editAt && now.getTime() - ms(f.editAt) < 60000) return 0; // לחיצה כפולה
    const next = (f.editCount || 0) + 1;
    tx.update(wRef, {
      editOpen: true, adminLocked: false, updatedAt: serverTimestamp(),
      "flow.editCount": next, "flow.editAt": serverTimestamp(), "flow.editOut": `edit_${short(id)}_${next}`,
    });
    return next;
  });
  if (!n) return { ok: false, error: "נוצר לפני רגע" };
  // הדף של העובד נפתח לעריכה מיד, בלי לחכות לסנכרון
  const L = (await getDoc(doc(db, "links", t))).data() || {};
  const pending = L.sub?.at && ms(L.syncedSubAt) < ms(L.sub.at);
  if (!pending) await updateDoc(doc(db, "links", t), linkView({ id, ...w, editOpen: true, adminLocked: false }, cfg));
  const keys = Object.keys(w.days || {}).filter((k) => k >= today(now) && isConfirmed(w.days[k])).sort();
  const text = fill(template(cfg, "edit"), {
    שם: firstName(w.name), שם_מלא: w.name, קישור: linkUrl(t), חתימה: cfg.signature,
    תאריכים: keys.length ? fmtDayLines(keys) : "(עוד אין ימים)",
  });
  await queue(`edit_${short(id)}_${n}`, { type: "edit", workerId: id, toName: w.name, to: phone, days: keys, text }, by);
  return { ok: true, phone: !!phone };
}

// ===== אישור ושליחה לכוח אדם (ההודעות למפקד כבויות) =====
const sameDays = (a, b) => (a || []).length === (b || []).length && (a || []).every((k, i) => k === b[i]);

// mainKey: הדף של כל התקופה לכוח אדם. כשיש כזה, ההודעה לכוח אדם כוללת רק את הקישור אליו
export async function approve(ids, cfg, by, { force = false, now = new Date(), mainKey = "" } = {}) {
  const hr = recipientsOf(cfg, "hr");
  // הודעות למפקד כבויות (גרסה 2.6.1, לבקשתך): נשאר רק כוח אדם. ההגדרות והנמענים נשמרים כמו שהם
  const cmd = cfg.cmdUpdates === true ? recipientsOf(cfg, "cmd") : [];
  if (!hr.length) throw new Error("צריך להגדיר נמען של כוח אדם (לשונית הודעות)");
  const from = today(now);
  const items = [];
  const chosen = [];
  const skipped = [];
  for (const id of ids) {
    const w = (await getDoc(doc(db, "workers", id))).data();
    if (!w) { skipped.push({ id, error: "לא נמצא" }); continue; }
    if (w.onHold) { skipped.push({ id, name: w.name, error: "בהמתנה" }); continue; }
    const p = (await getDoc(doc(db, "private", id))).data() || {};
    const days = Object.keys(w.days || {}).filter((k) => k >= from && isConfirmed(w.days[k])).sort();
    if (!days.length) { skipped.push({ id, name: w.name, error: "אין ימים מסומנים מהיום והלאה" }); continue; }
    const pn = normPn(p.personalNumber);
    if (!pn) { skipped.push({ id, name: w.name, error: "חסר מספר אישי" }); continue; }
    if (!force && w.flow?.hrReq && sameDays(days, w.flow.approvedDays)) {
      skipped.push({ id, name: w.name, error: "כבר אושר ונשלח עם אותם ימים" });
      continue;
    }
    chosen.push({ id, name: w.name, days, pn, update: !!w.flow?.hrReq, oldArrival: w.flow?.arrivalT || "" });
    // רשומה אחת לכל עובד, עם כל הימים שלו (בלי טווחים)
    items.push({ workerId: id, name: w.name, personalNumber: pn, open: days[0], close: days[days.length - 1], days });
  }
  if (!chosen.length) return { approved: [], skipped };

  const reqRef = doc(collection(db, "hrRequests"));
  const reqId = reqRef.id;
  // הדף של כוח אדם נפתח לפי מפתח אקראי (hrLinks/{key}). רק מי שיש לו את הקישור רואה את המספרים האישיים.
  const key = newToken();
  const link = `${site()}/c/${key}`;
  // כל יום בשורה משלו, כדי שמי שמזין את הצו יידע בדיוק לאילו ימים
  const hrList = chosen.map((c) =>
    `• ${c.name}${c.update ? " (עדכון)" : ""}\n   מ.א. ${c.pn}\n   ימי מילואים (${c.days.length}):\n${fmtDayLines(c.days, "   - ")}`).join("\n\n");
  const cmdList = chosen.map((c) => `• ${c.name} (${c.days.length} ימים):\n${fmtDayLines(c.days, "   - ")}`).join("\n\n");
  const b = writeBatch(db);
  b.set(reqRef, {
    status: "new", key, items, workers: chosen.map((c) => c.id), cmdList, siteUrl: site(),
    createdAt: serverTimestamp(), createdBy: by, signature: cfg.signature || "",
  });
  b.set(doc(db, "hrLinks", key), {
    items: items.map((it) => ({ name: it.name, personalNumber: it.personalNumber, open: it.open, close: it.close, days: it.days })),
    count: chosen.length, signature: cfg.signature || "", status: "open", createdAt: serverTimestamp(),
  });
  for (const c of chosen) {
    const upd = {
      "flow.approvedAt": serverTimestamp(), "flow.approvedBy": by, "flow.approvedDays": c.days, "flow.hrReq": reqId,
      "flow.hrOkAt": deleteField(), "flow.cmdOkOut": deleteField(), "flow.summonsOut": deleteField(),
      "flow.summonsAt": deleteField(), "flow.arrivalAt": deleteField(), "flow.arrivalVia": deleteField(), "flow.arrivalT": deleteField(),
      editOpen: false,
    };
    if (cfg.eveReminder !== false) for (const k of c.days) upd[`days.${k}.eve`] = true;
    b.update(doc(db, "workers", c.id), upd);
    // זימון ישן שעוד לא אושר: הקישור שלו מציג "הזימון עודכן"
    if (c.oldArrival) b.update(doc(db, "arrivals", c.oldArrival), { active: false });
  }
  await b.commit();
  // קישור אחד בלבד: הדף של כל התקופה אם יש, ואחרת דף האישור של הבקשה הזו
  const boardNote = mainKey ? "" : await boardNoteFor(chosen, from);
  for (const [i, r] of hr.entries()) {
    await queue(`hr_${reqId}_${i}`, {
      type: "hr", hrRequestId: reqId, toName: r.name, to: r.phone,
      text: fill(template(cfg, "hr"), { נמען: r.name, כמות: chosen.length, רשימה: hrList, קישור: mainKey ? boardLink(mainKey) : link, חתימה: cfg.signature }) + boardNote,
    }, by);
  }
  for (const [i, r] of cmd.entries()) {
    await queue(`cmdA_${reqId}_${i}`, {
      type: "cmd", hrRequestId: reqId, toName: r.name, to: r.phone,
      text: fill(template(cfg, "cmdApproved"), { נמען: r.name, כמות: chosen.length, רשימה: cmdList, חתימה: cfg.signature }),
    }, by);
  }
  if (cfg.summonsAfter === "approve") {
    for (const c of chosen) await queueSummons(c.id, reqId, cfg);
  }
  return { approved: chosen.map((c) => c.name), skipped, hrRequestId: reqId };
}

// זימון סופי לעובד, עם קישור לאישור הגעה
export async function queueSummons(workerId, reqId, cfg) {
  const id = `sum_${reqId}_${short(workerId)}`;
  if ((await getDoc(doc(db, "outbox", id))).exists()) return id;
  const wRef = doc(db, "workers", workerId);
  const w = (await getDoc(wRef)).data();
  if (!w || w.flow?.hrReq !== reqId) return null; // הוחלף באישור חדש יותר
  const days = w.flow.approvedDays || [];
  const phone = intlPhone((await getDoc(doc(db, "private", workerId))).data()?.phone);
  const t = newToken();
  await setDoc(doc(db, "arrivals", t), {
    first: firstName(w.name), daysText: `${days.length} ימים`, days, hours: cfg.hours || "", parking: cfg.parking || "",
    signature: cfg.signature || "", active: true, workerId, reqId, createdAt: serverTimestamp(),
  });
  const tpl = template(cfg, "summons");
  const text = fill(tpl, {
    שם: firstName(w.name), שם_מלא: w.name, תאריכים: daysVar(tpl, days), שעות: cfg.hours, חניה: cfg.parking,
    קישור: `${site()}/a/${t}`, חתימה: cfg.signature,
  });
  const q = await queue(id, { type: "summons", workerId, hrRequestId: reqId, toName: w.name, to: phone, days, text });
  if (q.created) await updateDoc(wRef, { "flow.summonsOut": id, "flow.summonsAt": serverTimestamp(), "flow.arrivalT": t });
  return id;
}

// ===== הודעה לחייל: "זימון המילואים שלך אושר!" עם הימים שכוח אדם אישרו, יום ותאריך בכל שורה =====
export const hrOkDays = (w, t = today()) => Object.keys(w.days || {}).filter((k) => k >= t && w.days[k]?.hrOk && isConfirmed(w.days[k])).sort();
const hashOf = (s) => { let h = 5381; for (const c of String(s)) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };
export async function queueHrOkMessage(workerId, cfg, by = "") {
  const w = (await getDoc(doc(db, "workers", workerId))).data();
  if (!w) throw new Error("החייל לא נמצא");
  const days = hrOkDays(w);
  if (!days.length) throw new Error("אין ימים שכוח אדם אישרו מהיום והלאה");
  const phone = intlPhone((await getDoc(doc(db, "private", workerId))).data()?.phone);
  const text = fill(template(cfg, "hrOkSoldier"), {
    שם: firstName(w.name), שם_מלא: w.name, ימים: fmtDayLines(days, ""), חתימה: cfg.signature,
  });
  // אותם ימים = אותה הודעה (לא נוצרת פעמיים). ימים אחרים = הודעה חדשה
  return queue(`hok_${short(workerId)}_${hashOf(days.join(","))}`, { type: "hrOkSoldier", workerId, toName: w.name, to: phone, days, text }, by);
}

// ===== כוח אדם לחצו "קיבלתי" בקישור שלהם =====
export async function processHrConfirm(req, hl, cfg, via = "link") {
  if (!req || req.effectsDone || hl?.status !== "confirmed") return false;
  for (const wid of req.workers || []) {
    const wRef = doc(db, "workers", wid);
    const w = (await getDoc(wRef)).data();
    if (!w || w.flow?.hrReq !== req.id) continue;
    const upd = { "flow.hrOkAt": w.flow.hrOkAt || hl.confirmedAt || serverTimestamp() };
    for (const k of w.flow.approvedDays || []) if (w.days?.[k]) upd[`days.${k}.hrOk`] = true;
    await updateDoc(wRef, upd);
  }
  for (const [i, r] of (cfg.cmdUpdates === true ? recipientsOf(cfg, "cmd") : []).entries()) {
    const q = await queue(`cmdOk_${req.id}_${i}`, {
      type: "cmd", hrRequestId: req.id, toName: r.name, to: r.phone,
      text: fill(template(cfg, "cmdHrOk"), { נמען: r.name, כמות: (req.workers || []).length, רשימה: req.cmdList || "", חתימה: cfg.signature }),
    });
    if (q.created && i === 0) {
      for (const wid of req.workers || []) {
        const w = (await getDoc(doc(db, "workers", wid))).data();
        if (w?.flow?.hrReq === req.id) await updateDoc(doc(db, "workers", wid), { "flow.cmdOkOut": q.id }).catch(() => {});
      }
    }
  }
  if (cfg.summonsAfter !== "approve") {
    for (const wid of req.workers || []) await queueSummons(wid, req.id, cfg);
  }
  await updateDoc(doc(db, "hrRequests", req.id), {
    status: "confirmed", confirmedAt: hl.confirmedAt || serverTimestamp(), confirmedVia: hl.confirmedVia || via, effectsDone: true,
  });
  return true;
}

// כוח אדם אישרו בטלפון או בהודעה, בלי ללחוץ על הקישור: המנהל מסמן, וההמשך זהה (עדכון למפקד וזימון לעובד)
export async function markHrConfirmed(reqId, cfg, by = "") {
  const rRef = doc(db, "hrRequests", reqId);
  const rs = await getDoc(rRef);
  if (!rs.exists()) throw new Error("הבקשה לכוח אדם לא נמצאה");
  const req = { id: reqId, ...rs.data() };
  if (req.effectsDone) return false;
  const hRef = doc(db, "hrLinks", req.key);
  const h0 = (await getDoc(hRef)).data();
  if (h0 && h0.status !== "confirmed") {
    await updateDoc(hRef, { status: "confirmed", confirmedAt: serverTimestamp(), confirmedVia: "manual", confirmedBy: by });
  }
  const hl = (await getDoc(hRef)).data() || { status: "confirmed" };
  return processHrConfirm(req, { ...hl, status: "confirmed" }, cfg, "manual");
}

// ===== העובד לחץ "מאשר/ת הגעה" בקישור של הזימון =====
export async function processArrival(t, a) {
  if (!a?.arrivalAt || a.processed) return false;
  const wRef = doc(db, "workers", a.workerId);
  await runTransaction(db, async (tx) => {
    const w = (await tx.get(wRef)).data();
    if (!w || w.flow?.hrReq !== a.reqId || w.flow?.arrivalAt) return;
    const upd = { "flow.arrivalAt": a.arrivalAt, "flow.arrivalVia": "link" };
    for (const k of w.flow?.approvedDays || []) if (w.days?.[k]) upd[`days.${k}.ok`] = true;
    tx.update(wRef, upd);
  });
  await updateDoc(doc(db, "arrivals", t), { processed: true });
  return true;
}

// ===== הודעות לערב: תזכורת לכל מי שמגיע מחר, וסיכום למפקד =====
export async function evening(workers, priv, cfg, { now = new Date(), by = "" } = {}) {
  const tomorrow = addDays(today(now), 1);
  const coming = workers.filter((w) => !w.onHold && isConfirmed(w.days?.[tomorrow]))
    .sort((a, b) => String(a.role || "").localeCompare(String(b.role || ""), "he") || String(a.name).localeCompare(String(b.name), "he"));
  const out = { eve: 0, daily: 0, coming: coming.length, tomorrow };
  if (cfg.eveReminder !== false) {
    for (const w of coming) {
      const d = w.days[tomorrow];
      if (!d.eve || d.eveSent) continue; // רק לימים שאושרו
      const text = fill(template(cfg, "eve"), {
        שם: firstName(w.name), שם_מלא: w.name, יום: dayNameOf(tomorrow), תאריך: fmtShort(tomorrow), שעות: cfg.hours, חניה: cfg.parking,
      });
      const q = await queue(`eve_${short(w.id)}_${tomorrow}`, { type: "eve", workerId: w.id, toName: w.name, to: intlPhone(priv[w.id]?.phone), days: [tomorrow], text }, by);
      if (q.created) out.eve++;
    }
  }
  if (coming.length) {
    const list = coming.map((w, i) => {
      const d = w.days[tomorrow];
      const hrMark = d.hrOk ? "✅ כוח אדם אישרו" : d.hr ? "⏳ כוח אדם טרם אישרו" : "⚠️ לא נשלח לכוח אדם";
      return `${i + 1}. ${w.name}${w.role ? ` (${w.role})` : ""} · ${hrMark}${d.ok ? " · 👍 אישר הגעה" : ""}`;
    }).join("\n");
    for (const r of recipientsOf(cfg, "daily")) {
      const text = fill(template(cfg, "daily"), { יום: dayNameOf(tomorrow), תאריך: fmtShort(tomorrow), כמות: coming.length, רשימה: list, חתימה: cfg.signature, נמען: r.name });
      const q = await queue(`daily_${tomorrow}_${r.phone}`, { type: "daily", toName: r.name, to: r.phone, text }, by);
      if (q.created) out.daily++;
    }
  }
  return out;
}

// ===== דף אישור זימונים לכוח אדם (/h/{מפתח}) =====
export const boardLink = (key) => `${site()}/h/${key}`;
const inPool = (w) => !w.onHold && !isFixed(w);
const liveDays = (w) => Object.keys(w.days || {}).filter((k) => isConfirmed(w.days[k]));
// השורות של דף: בלי מי שהמנהל הוריד מהדף (excluded). מי שהורד לא נמחק משום מקום, רק לא מוצג לכוח אדם
function itemsFor(b, workers, priv, now) {
  const ex = new Set(b.excluded || []);
  return boardItems({ ...b, items: (b.items || []).filter((it) => !ex.has(it.id)) },
    workers.filter((w) => inPool(w) && !ex.has(w.id)), (w) => normPn(priv[w.id]?.personalNumber), today(now), liveDays);
}
// כל החיילים שאפשר להציג בדף לטווח הזה (כולל מי שהמנהל בחר להוריד, כדי שאפשר יהיה להחזיר)
export function boardPreview(from, to, workers, priv, now = new Date()) {
  return boardItems({ from, to }, workers.filter(inPool), (w) => normPn(priv[w.id]?.personalNumber), today(now), liveDays);
}
// הורדה או החזרה של חיילים בדף קיים
export async function setBoardExcluded(key, excluded, workers, priv, now = new Date()) {
  const ref = doc(db, "hrBoards", key);
  return runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) throw new Error("הדף לא נמצא");
    const b = { ...s.data(), excluded: [...new Set(excluded)].sort() };
    const items = itemsFor(b, workers, priv, now);
    tx.update(ref, { excluded: b.excluded, items, ids: items.map((it) => it.id), updatedAt: serverTimestamp() });
    return items.length;
  });
}
// עריכה ידנית של הימים של חייל מתוך חלון דף הזימונים: הימים בטווח (מהיום והלאה) נקבעים לפי מה שנבחר.
// יום שירד נשמר כ"לא מגיע/ה" עם מה שהיה בו קודם (prev), כך ששום דבר לא נמחק.
// הימים שאישרת ושלחת לכוח אדם מתעדכנים בהתאם, ולכן השינוי מופיע בדף של כוח אדם (ירד / חדש) לאישור מחדש.
export async function adminSetDays(workerId, from, to, wanted, by, now = new Date()) {
  const t = today(now);
  const lo = from > t ? from : t;
  const ref = doc(db, "workers", workerId);
  const w = (await getDoc(ref)).data();
  if (!w) throw new Error("החייל לא נמצא");
  const want = new Set((wanted || []).filter((k) => k >= lo && k <= to));
  const upd = {};
  const added = [];
  const removed = [];
  for (let k = lo; k <= to; k = addDays(k, 1)) {
    const cur = w.days?.[k];
    const on = isConfirmed(cur);
    if (want.has(k) && !on) {
      upd[`days.${k}`] = { s: "come", src: "admin", at: serverTimestamp(), ...(cur?.s ? { prev: { s: cur.s, src: cur.src || "" } } : {}) };
      added.push(k);
    } else if (!want.has(k) && on) {
      upd[`days.${k}`] = { s: "off", src: "admin", at: serverTimestamp(), prev: { s: cur.s, src: cur.src || "" }, ...(cur.x ? { x: cur.x } : {}),
        ...(cur.hrOk ? { hrOk: true, ...(cur.hrOkAt !== undefined ? { hrOkAt: cur.hrOkAt } : {}) } : {}) };
      removed.push(k);
    }
  }
  if (!added.length && !removed.length) return { added, removed };
  const f = w.flow || {};
  if (f.hrReq) {
    const keep = (f.approvedDays || []).filter((k) => k < lo || k > to);
    const appr = [...new Set([...keep, ...want])].sort();
    upd["flow.approvedDays"] = appr;
    upd["flow.approvedAt"] = serverTimestamp();
    upd["flow.approvedBy"] = by;
    if (appr.some((k) => !(f.approvedDays || []).includes(k)) && f.hrOkAt) {
      upd["flow.hrOkAt"] = deleteField();
      upd["flow.hrOkVia"] = deleteField();
    }
  }
  upd.updatedAt = serverTimestamp();
  upd.adminEditedAt = serverTimestamp();
  await updateDoc(ref, upd);
  return { added, removed };
}
// סוף התקופה: סוף השיבוץ, או היום האחרון שחייל סימן אם הוא מאוחר יותר
export function periodEndOf(workers, t) {
  let end = SCHEDULE.end > t ? SCHEDULE.end : addDays(t, 6);
  for (const w of workers || []) if (inPool(w)) for (const k of liveDays(w)) if (k > end) end = k;
  return end;
}
// main: הדף של כל התקופה. יש רק אחד כזה, ואליו מפנה כל הודעה לכוח אדם
export async function createBoard(from, to, workers, priv, cfg, by, now = new Date(), excluded = [], { main = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || to < from) throw new Error("טווח תאריכים לא תקין");
  const hr = recipientsOf(cfg, "hr");
  if (!hr.length) throw new Error("צריך להגדיר נמען של כוח אדם (לשונית הודעות)");
  const ex = [...new Set(excluded || [])].sort();
  const items = itemsFor({ from, to, excluded: ex }, workers, priv, now);
  if (!items.length) throw new Error("אין חיילים שמגיעים בטווח הזה");
  const key = newToken();
  await setDoc(doc(db, "hrBoards", key), {
    from, to, items, ids: items.map((it) => it.id), excluded: ex, acks: {}, signature: cfg.signature || "",
    ...(main ? { main: true } : {}), createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  const range = main ? "כל התקופה" : `${fmtShort(from)}–${fmtShort(to)}`;
  for (const [i, r] of hr.entries()) {
    await queue(`hrb_${key}_${i}`, {
      type: "hrBoard", boardKey: key, toName: r.name, to: r.phone,
      text: fill(template(cfg, "hrBoard"), { נמען: r.name, טווח: range, כמות: items.length, קישור: boardLink(key), חתימה: cfg.signature }),
    }, by);
  }
  return { key, count: items.length, link: boardLink(key) };
}
// הודעה נוספת לכוח אדם עם הקישור לדף (למשל אחרי שינויים). לא מכינים שוב אם כבר מחכה הודעה כזאת לשליחה
export async function requeueBoard(key, cfg, by) {
  const s = await getDoc(doc(db, "hrBoards", key));
  if (!s.exists()) throw new Error("הדף לא נמצא");
  const b = s.data();
  const hr = recipientsOf(cfg, "hr");
  if (!hr.length) throw new Error("צריך להגדיר נמען של כוח אדם (לשונית הודעות)");
  const prev = (await getDocs(query(collection(db, "outbox"), where("boardKey", "==", key)))).docs.map((d) => d.data());
  const range = b.main ? "כל התקופה" : `${fmtShort(b.from)}–${fmtShort(b.to)}`;
  const stamp = Date.now().toString(36);
  let n = 0;
  for (const [i, r] of hr.entries()) {
    if (prev.some((o) => o.status === "ready" && o.to === r.phone)) continue;
    const q = await queue(`hrb_${key}_${i}_${stamp}`, {
      type: "hrBoard", boardKey: key, toName: r.name, to: r.phone,
      text: fill(template(cfg, "hrBoard"), { נמען: r.name, טווח: range, כמות: (b.items || []).length, קישור: boardLink(key), חתימה: cfg.signature }),
    }, by);
    if (q.created) n++;
  }
  return n;
}
// השורות של כל דף פעיל מתעדכנות לפי המצב של החיילים. רץ בתוך טרנזקציה, כדי לא לדרוס לחיצה של כוח אדם
async function refreshBoard(key, workers, priv, now) {
  const ref = doc(db, "hrBoards", key);
  return runTransaction(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists()) return false;
    const b = s.data();
    // הדף של כל התקופה מתארך לבד כשחייל מסמן יום אחרי הסוף שלו
    const to = b.main ? [b.to, periodEndOf(workers, today(now))].sort().pop() : b.to;
    const items = itemsFor({ ...b, to }, workers, priv, now);
    if (same(items, b.items || []) && to === b.to) return false;
    tx.update(ref, { items, ids: items.map((it) => it.id), ...(to !== b.to ? { to } : {}), updatedAt: serverTimestamp() });
    return true;
  });
}
// הודעה לכוח אדם על אישור מחדש: אם החייל בדף זימונים פעיל, מוסיפים את הקישור לדף שבו השינוי מסומן
async function boardNoteFor(chosen, from) {
  try {
    const snap = await getDocs(collection(db, "hrBoards"));
    const keys = snap.docs.filter((d) => {
      const b = d.data();
      return b.to >= from && chosen.some((c) => (b.ids || []).includes(c.id) || c.days.some((k) => k >= b.from && k <= b.to));
    }).map((d) => d.id);
    return keys.length ? `\n\nהשינויים מסומנים גם בדף אישור הזימונים:\n${keys.map(boardLink).join("\n")}` : "";
  } catch (e) {
    console.warn("boards", e);
    return "";
  }
}

// כוח אדם אישרו (או ביטלו) ימים בדף הזימונים: כל יום מסומן אצל החייל (hrOk, עם הזמן של הלחיצה hrOkAt).
// הלחיצה האחרונה מכל הדפים קובעת. כשכל הימים שאישרת ושלחת לכוח אדם אושרו, החייל מסומן "כוח אדם אישרו"
// (ואז אפשר לשלוח לו זימון). לא מוכנות הודעות אוטומטית, ושום יום לא נמחק.
async function applyBoardAcks(w, boards, t) {
  const f = w.flow || {};
  const ev = latestEvents(boards, w.id);
  const upd = {};
  const okNow = {};
  for (const [k, e] of Object.entries(ev)) {
    const d = w.days?.[k];
    // אישור נרשם רק ליום שהחייל מגיע בו. "ראיתי" על יום שירד נרשם גם הוא, כדי שלא יופיע שוב מחוק בדף אחר
    if (!d || (e.ok && !isConfirmed(d)) || e.ms >= Number.MAX_SAFE_INTEGER) continue;
    if (msOf(d.hrOkAt ?? 0) > e.ms || !!d.hrOk === e.ok) continue;
    upd[`days.${k}.hrOk`] = e.ok ? true : deleteField();
    upd[`days.${k}.hrOkAt`] = e.ms;
    okNow[k] = e.ok;
  }
  const isOk = (k) => (k in okNow ? okNow[k] : !!w.days?.[k]?.hrOk);
  const future = (f.approvedDays || []).filter((k) => k >= t);
  if (f.hrReq && future.length) {
    const all = future.every(isOk);
    if (all && !f.hrOkAt) {
      upd["flow.hrOkAt"] = serverTimestamp();
      upd["flow.hrOkVia"] = "board";
    } else if (!all && f.hrOkAt && f.hrOkVia === "board") {
      upd["flow.hrOkAt"] = deleteField();
      upd["flow.hrOkVia"] = deleteField();
    }
  }
  if (!Object.keys(upd).length) return false;
  await updateDoc(doc(db, "workers", w.id), upd);
  return true;
}

// ===== סנכרון: רץ בדף הניהול כשמשהו משתנה =====
// state: { workers (כולם), priv, links, linkPriv, hrReqs, hrLinks, arrivals, cfg }
export async function sync(state) {
  const cfg = state.cfg;
  const done = { subs: 0, hr: 0, arrivals: 0, mirrored: 0, boards: 0 };
  for (const [t, L] of Object.entries(state.links)) {
    if (L.sub?.at && ms(L.syncedSubAt) < ms(L.sub.at)) {
      try { if (await applySubmission(t, cfg)) done.subs++; } catch (e) { console.warn("submission", t, e); }
    }
  }
  const byKey = Object.fromEntries((state.hrReqs || []).filter((r) => r.key).map((r) => [r.key, r]));
  for (const [key, hl] of Object.entries(state.hrLinks)) {
    const req = byKey[key];
    if (hl.status === "confirmed" && req && !req.effectsDone) {
      try { if (await processHrConfirm(req, hl, cfg)) done.hr++; } catch (e) { console.warn("hr", key, e); }
    }
  }
  for (const [t, a] of Object.entries(state.arrivals)) {
    if (a.arrivalAt && !a.processed) {
      try { if (await processArrival(t, a)) done.arrivals++; } catch (e) { console.warn("arrival", t, e); }
    }
  }
  // דפי אישור הזימונים של כוח אדם: השורות מתעדכנות לפי הימים המאושרים
  const t0 = today();
  for (const [key, b] of Object.entries(state.hrBoards || {})) {
    if (!b || b.to < t0) continue;
    try { if (await refreshBoard(key, state.workers, state.priv, new Date())) done.boards++; } catch (e) { console.warn("board", key, e); }
  }
  const active = Object.values(state.hrBoards || {}).filter((b) => b && b.to >= t0);
  if (active.length) {
    for (const w of state.workers) {
      try { if (await applyBoardAcks(w, active, t0)) done.boards++; } catch (e) { console.warn("board ack", w.id, e); }
    }
  }
  // הדף של כל עובד מציג את המצב העדכני (ימים, אישור, נעילה)
  if (!done.subs && !done.hr && !done.arrivals) {
    for (const w of state.workers) {
      const t = state.priv[w.id]?.inviteToken;
      const L = t && state.links[t];
      if (!L) continue;
      const v = linkView(w, cfg);
      const cur = Object.fromEntries(Object.keys(v).map((k) => [k, L[k]]));
      const pending = L.sub?.at && ms(L.syncedSubAt) < ms(L.sub.at);
      if (!pending && !same(v, cur)) {
        try { await updateDoc(doc(db, "links", t), v); done.mirrored++; } catch (e) { console.warn("mirror", t, e); }
      }
      const pn = normPn(state.priv[w.id]?.personalNumber);
      const lp = state.linkPriv[t];
      if (pn && lp && lp.pn !== pn) {
        try { await updateDoc(doc(db, "linkPriv", t), { pn }); } catch (e) { console.warn("pn", t, e); }
      }
    }
  }
  return done;
}
