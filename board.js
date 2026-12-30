// דף אישור הזימונים לכוח אדם (/h/{מפתח}). פונקציות טהורות בלי תלויות, כדי שאפשר לבדוק אותן ב־node.
//
// לכל דף יש טווח ימים (from..to). לכל חייל שסימן ימים שהוא מגיע בטווח יש שורה (item):
//   days  - הימים שהחייל מגיע בטווח (מהיום והלאה, וגם ימים שעברו ואושרו)
//   ok    - מבין days: הימים שכוח אדם אישרו (לפי דף הניהול, בזמן העדכון האחרון של השורה)
//   okMs  - מתי נקבע המצב של כל יום (כדי שלחיצה חדשה יותר בדף תגבר)
//   gone  - ימים שכוח אדם אישרו וירדו מאז (מוצגים מחוקים עד שכוח אדם מסמנים שראו)
//   rev   - עולה בכל שינוי בימים
// כוח אדם מאשרים כל יום בנפרד: acks[id].d[יום] = { ok, at }. לחיצה נוספת מבטלת (ok: false).
// גרסאות קודמות אישרו חייל שלם: acks[id] = { rev, at } (כל הימים של אותה גרסה). זה עדיין נקרא כאישור של כל הימים.
// את השורות מעדכן דף הניהול. כוח אדם כותבים רק את acks.

export const uniqSort = (a) => [...new Set((a || []).map(String))].sort();
export const sameList = (a, b) => (a || []).length === (b || []).length && (a || []).every((x, i) => x === b[i]);
// זמן (Timestamp של Firestore, מספר, או null בזמן שמירה שעוד לא הסתיימה = הכי חדש)
export function msOf(v) {
  if (v === null || v === undefined) return Number.MAX_SAFE_INTEGER;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  return 0;
}
// האירועים של כוח אדם לחייל בדף אחד: { יום: { ok, ms } }
export function boardEvents(board, id) {
  const ack = (board.acks || {})[id];
  const it = (board.items || []).find((x) => x.id === id);
  const out = {};
  if (!ack) return out;
  // אישור של חייל שלם (גרסה קודמת): כל הימים של אותה גרסה, או מה שנשמר מאישור קודם
  if (ack.rev !== undefined && it) {
    const ms = msOf(ack.at);
    const legacy = ack.rev === it.rev ? it.days : (Array.isArray(it.acked) && !Array.isArray(it.ok) ? it.acked : []);
    for (const k of legacy || []) out[k] = { ok: true, ms };
  }
  for (const [k, e] of Object.entries(ack.d || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !e || typeof e !== "object") continue;
    const ms = msOf(e.at);
    if (!out[k] || out[k].ms <= ms) out[k] = { ok: e.ok === true, ms };
  }
  return out;
}

// השורות של הדף לפי המצב העדכני של החיילים
// workers: רק מי שבשיבוץ המילואים. pnOf(w): מספר אישי. t: היום. liveOf(w): הימים שהחייל מגיע (מסומנים כסגורים)
// מה שכוח אדם אישרו: הלחיצה האחרונה בדף הזה, או הסימון שנשמר אצל החייל (hrOk) אם הוא חדש יותר (למשל מדף אחר)
export function boardItems(board, workers, pnOf, t, liveOf = null) {
  const live = liveOf || ((w) => Object.keys(w.days || {}));
  const prev = new Map((board.items || []).map((it) => [it.id, it]));
  const byId = new Map(workers.map((w) => [w.id, w]));
  const ids = [...prev.keys(), ...workers.map((w) => w.id).filter((id) => !prev.has(id))];
  const out = [];
  for (const id of ids) {
    const w = byId.get(id);
    const p = prev.get(id);
    const ev = boardEvents(board, id);
    const resolve = (k) => {
      const wd = w?.days?.[k];
      const wk = { ok: !!wd?.hrOk, ms: msOf(wd?.hrOkAt ?? 0) };
      const e = ev[k];
      return e && e.ms >= wk.ms ? { ok: e.ok, ms: e.ms } : wk;
    };
    const inRange = (k) => k >= board.from && k <= board.to;
    const mine = w ? uniqSort((live(w) || []).filter(inRange)) : [];
    // מהיום והלאה כל הימים; ימים שעברו נשארים רק אם אושרו
    const days = mine.filter((k) => k >= t || resolve(k).ok);
    const ok = days.filter((k) => resolve(k).ok);
    // ימים שאושרו וירדו: מכל מה שהיה בשורה הזו קודם, ומכל לחיצה בדף
    const cand = uniqSort([...(p?.days || []), ...(p?.gone || []), ...(p?.was || []), ...Object.keys(ev)]);
    const gone = cand.filter((k) => inRange(k) && k >= t && !days.includes(k) && resolve(k).ok);
    const okMs = Object.fromEntries([...days, ...gone].map((k) => [k, resolve(k).ms]).filter(([, m]) => m > 0 && m < Number.MAX_SAFE_INTEGER));
    if (!days.length && !gone.length) continue;
    const rev = p ? (sameList(p.days, days) ? (Number(p.rev) || 1) : (Number(p.rev) || 0) + 1) : 1;
    const item = { id, name: String(w?.name || p?.name || ""), pn: String((w && pnOf(w)) || p?.pn || ""), days, ok, okMs, gone, rev };
    if (!days.length) item.was = gone;
    out.push(item);
  }
  return out;
}

// האם יום אושר, כולל לחיצות בדף שעוד לא נקלטו בדף הניהול
export function dayOk(it, k, acks = {}) {
  const e = boardEvents({ acks, items: [it] }, it.id)[k];
  const base = { ok: (it.ok || []).includes(k) || (it.gone || []).includes(k), ms: Number((it.okMs || {})[k]) || 0 };
  return e && e.ms >= base.ms ? e.ok : base.ok;
}
// מה מוצג לחייל: ימים שאושרו, ימים שמחכים לאישור, וימים שירדו ועוד לא סומן שראו
export function itemView(it, acks = {}) {
  const ok = it.days.filter((k) => dayOk(it, k, acks));
  const wait = it.days.filter((k) => !ok.includes(k));
  const gone = (it.gone || []).filter((k) => dayOk(it, k, acks));
  return { ok, wait, gone };
}
// מצב של שורה: ok הכל אושר · new עוד לא אושר אף יום · partial חלק אושרו · changed ירדו ימים שאושרו · cancel כל הימים ירדו · cancelOk ראו את הביטול
export function itemState(it, acks = {}) {
  const v = itemView(it, acks);
  if (!it.days.length) return v.gone.length ? "cancel" : "cancelOk";
  if (v.gone.length) return "changed";
  if (!v.wait.length) return "ok";
  return v.ok.length ? "partial" : "new";
}
export const isDone = (st) => st === "ok" || st === "cancelOk";

export function boardProgress(board) {
  const items = board.items || [];
  const st = items.map((it) => itemState(it, board.acks));
  const views = items.map((it) => itemView(it, board.acks));
  return {
    total: items.length,
    done: st.filter(isDone).length,
    ok: st.filter((s) => s === "ok").length,
    changed: st.filter((s) => s === "changed" || s === "cancel").length,
    waiting: st.filter((s) => !isDone(s)).length,
    days: views.reduce((a, v) => a + v.ok.length + v.wait.length, 0),
    daysOk: views.reduce((a, v) => a + v.ok.length, 0),
  };
}

// לדף הניהול: מה כוח אדם אישרו לחייל מסוים, בכל הדפים שעוד פעילים
// מחזיר null, או { st: "ok" | "wait" | "changed" | "cancel", days: [ימים שאושרו] }
export function workerBoardState(boards, wid, t) {
  let st = null;
  const days = [];
  for (const b of boards) {
    if (!b || b.to < t) continue;
    const it = (b.items || []).find((x) => x.id === wid);
    if (!it) continue;
    const s = itemState(it, b.acks);
    days.push(...itemView(it, b.acks).ok);
    if (s === "cancelOk") continue;
    const rank = { ok: 1, new: 2, partial: 2, changed: 3, cancel: 3 }[s];
    const cur = { ok: 1, wait: 2, changed: 3, cancel: 3 }[st] || 0;
    if (rank > cur) st = rank === 1 ? "ok" : rank === 2 ? "wait" : s;
  }
  return st ? { st, days: uniqSort(days) } : null;
}
// לסנכרון: הלחיצה האחרונה של כוח אדם לכל יום של חייל, מכל הדפים
export function latestEvents(boards, wid) {
  const out = {};
  for (const b of boards) {
    for (const [k, e] of Object.entries(boardEvents(b, wid))) if (!out[k] || out[k].ms < e.ms) out[k] = e;
  }
  return out;
}

// ברירת המחדל לטווח: מהיום ועד יום שבת של השבוע הבא, כלומר השבת הראשונה שהיא לפחות שישה ימים מהיום
// (ביום ראשון: עד השבת של אותו שבוע; ביום אחר: עד השבת של השבוע שאחריו)
export function defaultRange(t) {
  const d = new Date(`${t}T00:00:00Z`);
  const e = new Date(d.getTime() + 6 * 86400000);
  e.setUTCDate(e.getUTCDate() + ((6 - e.getUTCDay() + 7) % 7));
  return { from: t, to: e.toISOString().slice(0, 10) };
}
