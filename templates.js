// תבניות ההודעות ועיצוב תאריכים. פונקציות טהורות בלי תלויות.
// פונקציות טהורות: אפשר לבדוק אותן ב־node בלי דפדפן.

export const DEFAULT_TEMPLATES = {
  invite:
    "שלום {שם},\n\nכדי לשבץ את ימי המילואים שלך לחודש הקרוב, נכנסים לקישור ומסמנים את הימים שמגיעים:\n{קישור}\n\nשעות {שעות} · חניה ב{חניה}\n\nבברכה,\n{חתימה}",
  summons:
    "שלום {שם},\n\nהימים שהזנת אושרו על ידי כוח אדם והמפקד, ולכן את/ה מזומן/ת למילואים בימים האלה:\n{תאריכים}\n\nשעות: {שעות}\nחניה ב{חניה}.\n\nנא לאשר הגעה:\n{קישור}\n\nבברכה,\n{חתימה}",
  hr:
    "שלום {נמען},\n\nבקשה לזימון למילואים ({כמות}):\n\n{רשימה}\n\nלאישור יש להיכנס לקישור:\n{קישור}\n\nתודה,\n{חתימה}",
  cmdApproved:
    "שלום {נמען},\n\nנשלחו לכוח אדם זימונים ({כמות}):\n\n{רשימה}\n\nאעדכן כשכוח אדם יאשרו קבלה.\n\n{חתימה}",
  cmdHrOk:
    "שלום {נמען},\n\n✅ כוח אדם אישרו קבלה של הזימונים:\n\n{רשימה}\n\n{חתימה}",
  edit:
    "שלום {שם},\n\nפתחתי לך לעריכה את ימי המילואים שלך. אפשר לשנות אותם ולשלוח שוב בקישור:\n{קישור}\n\nהימים שרשומים עכשיו:\n{תאריכים}\n\nאחרי השינוי נאשר את הימים מחדש מול כוח אדם.\n\nבברכה,\n{חתימה}",
  hrBoard:
    "שלום {נמען},\n\nזה הקישור לדף אישור זימוני המילואים לכל התקופה ({כמות} חיילים).\nלכל חייל מופיעים שם, מספר אישי וכל הימים. לוחצים על כל תאריך כדי לאשר אותו, או מאשרים בבת אחת עד תאריך שבוחרים:\n{קישור}\n\nהדף מתעדכן לבד: ימים חדשים ושינויים יופיעו באותו קישור.\n\nתודה,\n{חתימה}",
  hrWeek:
    "שלום {נמען},\n\nזימוני המילואים לשבוע הבא, {טווח} ({כמות}):\n\n{רשימה}\n\nתודה,\n{חתימה}",
  hrOkSoldier:
    "זימון המילואים שלך אושר! אנא התייצב ליום מילואים בין השעות 09:00-17:00 בימים הבאים:\n{ימים}",
  daily:
    "סיכום למחר, יום {יום} {תאריך}: {כמות} מגיעים\n\n{רשימה}\n\n{חתימה}",
  eve:
    "שלום {שם},\n\nתזכורת: מחר, יום {יום} {תאריך}, יום מילואים.\n🕘 {שעות}\n🅿️ חניה ב{חניה}\n\nנתראה!",
};

// לדף הניהול: שם התבנית ואילו שדות אפשר לשים בה
export const TEMPLATE_INFO = {
  invite: { label: "קישור למילוי לעובד", vars: ["שם", "שם_מלא", "קישור", "שעות", "חניה", "חתימה"] },
  summons: { label: "זימון סופי לעובד", vars: ["שם", "שם_מלא", "תאריכים", "שעות", "חניה", "קישור", "חתימה"] },
  hr: { label: "לכוח אדם (עם כפתור אישור)", vars: ["נמען", "כמות", "רשימה", "קישור", "חתימה"] },
  edit: { label: "קישור לעריכת הימים של העובד", vars: ["שם", "שם_מלא", "קישור", "תאריכים", "חתימה"] },
  hrBoard: { label: "לכוח אדם: קישור אחד לדף אישור הזימונים של כל התקופה", vars: ["נמען", "טווח", "כמות", "קישור", "חתימה"] },
  hrWeek: { label: "לכוח אדם: מי מזומן בשבוע הבא (נשלחת בכל יום שלישי)", vars: ["נמען", "טווח", "כמות", "רשימה", "חתימה"] },
  hrOkSoldier: { label: "לחייל: זימון המילואים שלך אושר (הימים שכוח אדם אישרו)", vars: ["שם", "שם_מלא", "ימים", "חתימה"] },
  cmdApproved: { label: "למפקד: זימונים נשלחו לכוח אדם", vars: ["נמען", "כמות", "רשימה", "חתימה"] },
  cmdHrOk: { label: "למפקד: כוח אדם אישרו", vars: ["נמען", "כמות", "רשימה", "חתימה"] },
  daily: { label: "סיכום ערב: מי מגיע מחר", vars: ["יום", "תאריך", "כמות", "רשימה", "חתימה"] },
  eve: { label: "תזכורת לעובד ערב לפני", vars: ["שם", "שם_מלא", "יום", "תאריך", "שעות", "חניה"] },
};

export function fill(tpl, vars) {
  return String(tpl || "").replace(/\{([^{}\s]+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

export function template(cfg, name) {
  const t = cfg?.templates?.[name];
  return typeof t === "string" && t.trim() ? t : DEFAULT_TEMPLATES[name];
}

const DAY_FULL = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const parse = (k) => { const [y, m, d] = k.split("-").map(Number); return { y, m, d }; };
const next = (k) => { const t = new Date(`${k}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); };

export function dayNameOf(key) {
  return DAY_FULL[new Date(`${key}T00:00:00Z`).getUTCDay()];
}
// 15/12/2026
export function fmtDate(key) {
  const { y, m, d } = parse(key);
  return `${d}/${m}/${y}`;
}
// 15/12
export function fmtShort(key) {
  const { m, d } = parse(key);
  return `${d}/${m}`;
}
// ימים רצופים לטווחים: [{start, end, days}]
export function toRanges(keys) {
  const out = [];
  for (const k of [...new Set(keys)].sort()) {
    const last = out[out.length - 1];
    if (last && next(last.end) === k) { last.end = k; last.days.push(k); } else out.push({ start: k, end: k, days: [k] });
  }
  return out;
}
// טווח אחד: 15–17/12/2026, או 30/12/2026–2/1/2027
export function fmtRange(start, end) {
  if (start === end) return fmtDate(start);
  const a = parse(start);
  const b = parse(end);
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d}/${b.m}/${b.y}`;
  if (a.y === b.y) return `${a.d}/${a.m}–${b.d}/${b.m}/${b.y}`;
  return `${fmtDate(start)}–${fmtDate(end)}`;
}
// כמה טווחים: "15–17/12/2026, 22/12/2026 ו־5/1/2027"
export function fmtRanges(keys) {
  const parts = toRanges(keys).map((r) => fmtRange(r.start, r.end));
  if (parts.length <= 1) return parts[0] || "";
  return `${parts.slice(0, -1).join(", ")} ו־${parts[parts.length - 1]}`;
}
// כל יום בשורה נפרדת, בלי טווחים: "• יום ראשון 21/12/2026"
export function fmtDayLines(keys, bullet = "• ") {
  return [...new Set(keys || [])].filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort()
    .map((k) => `${bullet}יום ${dayNameOf(k)} ${fmtDate(k)}`).join("\n");
}
// הימים מ־open עד close (לרשומות ישנות שנשמרו כטווח)
export function daysBetween(open, close) {
  const out = [];
  if (!open || !close || open > close) return out;
  for (let k = open; k <= close && out.length < 400; k = next(k)) out.push(k);
  return out;
}
// שם התבנית: אם {תאריכים} באמצע שורה (תבנית ישנה), הרשימה מתחילה בשורה חדשה
export function daysVar(tpl, keys) {
  const lines = fmtDayLines(keys);
  return /[^\s][ \t]*\{תאריכים\}/.test(String(tpl || "")) ? `\n${lines}\n` : lines;
}
export function firstName(name) {
  return String(name || "").trim().split(/\s+/)[0] || "";
}

// ===== הודעה למפקד: מי מזומן בשבוע הקרוב, שם · יום · תאריך, שורה מתחת לשורה =====
export const ROSTER_TEMPLATE =
  "שלום {נמען},\n\nאלה האנשים שמזומנים למילואים בשבוע הקרוב, {מקור} ({כמות}):\n\n{רשימה}\n\nאפשר לאשר לי שכוח אדם אישרו את הימים האלה?\n\nתודה,\n{חתימה}";
// people: [{ name, days: ["YYYY-MM-DD", ...] }]. by: "date" (ברירת מחדל) או "name"
export function rosterRows(people, from, to, by = "date") {
  const rows = [];
  for (const p of people || []) {
    for (const k of new Set(p?.days || [])) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && (!from || k >= from) && (!to || k <= to)) rows.push({ name: String(p.name || "").trim(), k });
    }
  }
  const byName = (a, b) => a.name.localeCompare(b.name, "he");
  const byDate = (a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0);
  rows.sort(by === "name" ? (a, b) => byName(a, b) || byDate(a, b) : (a, b) => byDate(a, b) || byName(a, b));
  return rows;
}
// שורה ריקה בין יום ליום (ובסדר לפי שם: בין אדם לאדם), כדי שיהיה ברור
export function rosterLines(rows, by = "date") {
  const key = (r) => (by === "name" ? r.name : r.k);
  return rows.map((r, i) => `${i && key(r) !== key(rows[i - 1]) ? "\n" : ""}${r.name} · יום ${dayNameOf(r.k)} ${fmtDate(r.k)}`).join("\n");
}
export function rosterMessage(people, { from, to, by = "date", toName = "", signature = "", onlyWorker = true, tpl = ROSTER_TEMPLATE } = {}) {
  const rows = rosterRows(people, from, to, by);
  const n = new Set(rows.map((r) => r.name)).size;
  const text = fill(tpl, {
    נמען: toName || "",
    מקור: onlyWorker ? "לפי הימים שהם הזינו בעצמם" : "לפי הימים שמסומנים במערכת",
    כמות: `${n} אנשים, ${rows.length} ימים`,
    רשימה: rosterLines(rows, by) || "(אין אף אחד מזומן בימים האלה)",
    חתימה: signature || "",
  }).replace(/^שלום ,/, "שלום,").replace(/\n+$/, "");
  return { text, rows, people: n };
}

// ===== הודעה לכוח אדם בכל יום שלישי: מי מזומן בשבוע הבא (ראשון עד שבת), לפי ימים =====
// people: [{ name, pn, days: ["YYYY-MM-DD", ...] }]
export function hrWeekLines(people, from, to) {
  const byDay = new Map();
  for (const p of people || []) {
    for (const k of new Set(p?.days || [])) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k < from || k > to) continue;
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(p);
    }
  }
  return [...byDay.keys()].sort().map((k) => {
    const list = byDay.get(k).sort((a, b) => String(a.name).localeCompare(String(b.name), "he"));
    return `יום ${dayNameOf(k)} ${fmtDate(k)} (${list.length}):\n${list.map((p) => `• ${String(p.name || "").trim()}${p.pn ? ` · מ.א. ${p.pn}` : ""}`).join("\n")}`;
  }).join("\n\n");
}
export function hrWeekMessage(people, { from, to, toName = "", signature = "", tpl = DEFAULT_TEMPLATES.hrWeek } = {}) {
  const inWeek = (people || []).map((p) => ({ ...p, days: (p.days || []).filter((k) => k >= from && k <= to) })).filter((p) => p.days.length);
  const nDays = inWeek.reduce((a, p) => a + new Set(p.days).size, 0);
  const text = fill(tpl, {
    נמען: toName || "",
    טווח: `יום ראשון ${fmtDate(from)} עד שבת ${fmtDate(to)}`,
    כמות: `${inWeek.length} חיילים, ${nDays} ימים`,
    רשימה: hrWeekLines(inWeek, from, to) || "(אין אף אחד מזומן בשבוע הזה)",
    חתימה: signature || "",
  }).replace(/^שלום ,/, "שלום,").replace(/\n+$/, "");
  return { text, people: inWeek.length, days: nDays };
}
