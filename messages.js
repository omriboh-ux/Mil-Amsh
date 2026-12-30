// יצירת הודעות. פונקציות טהורות (בלי Firebase ובלי דפדפן), כדי שאפשר יהיה לחבר אותן בעתיד
// לשליחה אוטומטית (למשל WhatsApp Business API) בלי לשנות את הלוגיקה.
import { STATUSES, INFO, addDays, dayFull, dayShort, dm, dow, parseKey, sortedDays } from "./common.js";

export function isConfirmed(day) {
  return !!(day && STATUSES[day.s]?.confirmed);
}

export function dmy(key) {
  const d = parseKey(key);
  return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`;
}

export function infoLines() {
  return `שעות העבודה: ${INFO.hours}\nחניה: ${INFO.parking}`;
}

// מאחד ימים סגורים ברצף לטווחי צו (פתיחה/סגירה). ימים מסוג שונה (למשל יממ) נשארים בטווח נפרד.
// bridgeWeekend: לחבר טווח של עד חמישי עם טווח שמתחיל ביום ראשון שאחריו.
export function groupRanges(days, from, to, { bridgeWeekend = false } = {}) {
  const keys = sortedDays(days).filter((k) => k >= from && k <= to && isConfirmed(days[k]));
  const kind = (k) => (days[k].s === "come" || days[k].s === "shift" ? "regular" : days[k].s);
  const ranges = [];
  for (const k of keys) {
    const last = ranges[ranges.length - 1];
    const contiguous = last && kind(k) === last.kind && (
      addDays(last.end, 1) === k ||
      (bridgeWeekend && dow(last.end) === 4 && addDays(last.end, 3) === k)
    );
    if (contiguous) {
      last.end = k;
      last.days.push(k);
    } else {
      ranges.push({ start: k, end: k, kind: kind(k), days: [k] });
    }
  }
  return ranges;
}

export function kindLabel(kind) {
  if (kind === "regular") return "";
  return STATUSES[kind]?.label || kind;
}

function dayLine(k, d) {
  const st = STATUSES[d.s];
  const extra = [d.s !== "come" ? st?.label : "", d.x || ""].filter(Boolean).join(", ");
  return `• יום ${dayFull(k)} ${dm(k)}${extra ? ` (${extra})` : ""}`;
}

// הודעה אישית לעובד: ימי המילואים שלו בשבוע מסוים
export function weekMessage(w, weekStartKey) {
  const lines = [];
  for (let i = 0; i < 7; i++) {
    const k = addDays(weekStartKey, i);
    const d = w.days?.[k];
    if (isConfirmed(d)) lines.push(dayLine(k, d));
  }
  if (!lines.length) return "";
  return `היי ${w.name},\nימי המילואים שלך בשבוע ${dm(weekStartKey)}–${dm(addDays(weekStartKey, 6))}:\n${lines.join("\n")}\n\n${infoLines()}\n\nאפשר להשיב "מגיע" כדי לאשר. אם משהו לא מסתדר, תעדכן/י אותי.`;
}

// הודעת זימון לעובד על טווח אחד (צו)
export function summonsMessage(w, range) {
  const lines = range.days.map((k) => dayLine(k, w.days[k]));
  const kl = kindLabel(range.kind);
  return `היי ${w.name},\nזימון למילואים${kl ? ` (${kl})` : ""}: ${range.start === range.end ? dmy(range.start) : `${dmy(range.start)} עד ${dmy(range.end)}`}\n${lines.join("\n")}\n\n${infoLines()}\n\nאפשר לאשר שקיבלת ושאת/ה מגיע/ה?`;
}

// תזכורת בבוקר של יום הזימון
export function morningMessage(w, k) {
  const d = w.days?.[k] || {};
  const extra = [d.s && d.s !== "come" ? STATUSES[d.s]?.label : "", d.x || ""].filter(Boolean).join(", ");
  return `בוקר טוב ${w.name},\nתזכורת: היום, יום ${dayFull(k)} ${dm(k)}, יום מילואים${extra ? ` (${extra})` : ""}.\n${infoLines()}\n\nנתראה!`;
}

// שורות למשאבי אנוש: פרטי העובד ותאריכי פתיחה וסגירה של צו
export function hrRows(workers, privateById, from, to, opts) {
  const rows = [];
  for (const w of workers) {
    const p = privateById[w.id] || {};
    for (const r of groupRanges(w.days || {}, from, to, opts)) {
      rows.push({
        workerId: w.id, name: w.name, personalNumber: p.personalNumber || "", role: w.role || "",
        open: r.start, close: r.end, kind: kindLabel(r.kind), count: r.days.length, range: r,
      });
    }
  }
  rows.sort((a, b) => a.open.localeCompare(b.open) || a.name.localeCompare(b.name, "he"));
  return rows;
}

// הודעה למשאבי אנוש. confirmLink: קישור לאישור קבלה בלחיצה (כשהשליחה דרך המערכת)
export function hrMessage(rows, from, to, { confirmLink = "", hrName = "" } = {}) {
  if (!rows.length) return "";
  const lines = rows.map((r) =>
    `• ${r.name}\n   מ.א. ${r.personalNumber || "חסר"}\n   פתיחת צו: ${dmy(r.open)}\n   סגירת צו: ${dmy(r.close)}${r.kind ? ` (${r.kind})` : ""}`);
  const ask = confirmLink
    ? `\n\nאפשר לאשר שקיבלת? לחיצה על הקישור מאשרת:\n${confirmLink}\n(או פשוט להשיב "אושר")`
    : "\n\nאפשר לאשר שקיבלת?";
  return `היי${hrName ? ` ${hrName}` : ""}, בקשה לפתיחת צווי מילואים (${rows.length}):\n\n${lines.join("\n\n")}${ask}\n\nתודה!`;
}

// סיכום למפקד: שורה לכל יום עם השמות (ימים סגורים בלבד)
export function commanderSummary(workers, weekStartKey) {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const k = addDays(weekStartKey, i);
    const names = workers.filter((w) => isConfirmed(w.days?.[k])).map((w) => w.name);
    if (names.length) out.push(`${dayShort(k)} ${dm(k)} | ${names.join(", ")}`);
  }
  return out.join("\n");
}
