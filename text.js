// תאריכים וטקסטים קטנים. פונקציות טהורות בלי תלויות (דף הניהול, דף העובד והבדיקות).
const TZ = "Asia/Jerusalem";

// התאריך והשעה עכשיו בישראל
export function israelNow(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return { key: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}
export function addDays(key, n) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// סטטוסים של יום שנחשבים "מגיע"
export const CONFIRMED = ["come", "shift", "yamam", "tzav8"];
export function isConfirmed(day) {
  return !!day && CONFIRMED.includes(day.s);
}

// טלפון לפורמט של Green API
export function chatId(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  return d ? `${d}@c.us` : "";
}
// טלפון נייד ישראלי (או בינלאומי) לפורמט 9725XXXXXXXX. מחזיר "" אם לא תקין.
export function intlPhone(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "972" + d.slice(1);
  else if (d.length === 9 && d.startsWith("5")) d = "972" + d;
  if (d.startsWith("972")) return /^9725\d{8}$/.test(d) ? d : "";
  return d.length >= 10 && d.length <= 15 ? d : "";
}
export function normPn(s) {
  return String(s || "").replace(/\D/g, "");
}
export function cleanName(s) {
  return String(s || "").replace(/[<>{}]/g, "").replace(/\s+/g, " ").trim().slice(0, 30);
}

// תשובה של עובד בוואטסאפ שנחשבת אישור הגעה
export function isConfirmText(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t || t.length > 60) return false;
  if (/(^|[\s,.])(לא|אין|אולי|לצערי)([\s,.!?]|$)/.test(t)) return false;
  return /(אושר|מאשר|מאשרת|קיבלתי|התקבל|מגיע|מגיעה|בסדר|סגור|👍|✅|✔|^כן\b|^ok\b|^אוקי)/.test(t);
}

export function escHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
