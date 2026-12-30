// משותף לדף העובד ולדף הניהול
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import { getFirestore, connectFirestoreEmulator, doc, getDoc } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { getAuth, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import { firebaseConfig, SCHEDULE, INFO, DEFAULT_TEAMS, DEFAULT_LEVELS, SERVICE_TYPES } from "./config.js";

export { SCHEDULE, INFO, DEFAULT_TEAMS, DEFAULT_LEVELS, SERVICE_TYPES };

export const configMissing = String(firebaseConfig.apiKey || "").startsWith("PASTE_");

// מצב בדיקה מקומית: פרויקט demo-* על localhost מתחבר לאמולטורים של Firebase
export const useEmulators =
  ["localhost", "127.0.0.1"].includes(location.hostname) &&
  String(firebaseConfig.projectId).startsWith("demo-");

export const app = configMissing ? null : initializeApp(firebaseConfig);
export const db = app ? getFirestore(app) : null;
export const auth = app ? getAuth(app) : null;

if (useEmulators && db) {
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
}

// ===== הגדרות (צוותים ורמות) שנשמרות בענן ונערכות בדף הניהול =====
export function normalizeSettings(data) {
  const teams = Array.isArray(data?.teams) && data.teams.length ? data.teams : DEFAULT_TEAMS;
  const levels = Array.isArray(data?.levels) && data.levels.length ? data.levels : DEFAULT_LEVELS;
  return { teams, levels };
}
export async function loadSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "main"));
    return normalizeSettings(snap.exists() ? snap.data() : null);
  } catch (e) {
    console.warn("settings", e);
    return normalizeSettings(null);
  }
}

// מקור של כל נתון: העובד מהדף שלו, או המנהל ידנית
export const SOURCES = {
  worker: { label: "הוזן ע״י העובד/ת", icon: "👤" },
  admin: { label: "הוזן ידנית", icon: "✎" },
};
export function fmtTime(ts) {
  if (!ts) return "";
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (isNaN(d)) return "";
  return d.toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}
export function srcText(src, at) {
  const s = SOURCES[src];
  if (!s) return "מקור לא ידוע";
  const t = fmtTime(at);
  return `${s.icon} ${s.label}${t ? ` · ${t}` : ""}`;
}

// ===== סטטוסים =====
// come = מגיע/ה (מה שהעובד מסמן בעצמו). השאר נקבעים בדף הניהול.
export const STATUSES = {
  come: { label: "מגיע/ה", short: "מגיע", cls: "st-come", confirmed: true },
  shift: { label: "משמרת", short: "משמרת", cls: "st-shift", confirmed: true },
  yamam: { label: "יממ", short: "יממ", cls: "st-yamam", confirmed: true },
  tzav8: { label: "צו 8", short: "צו 8", cls: "st-tzav8", confirmed: true },
  notice: { label: "בתיאום מראש", short: "בתיאום", cls: "st-notice", confirmed: false },
  maybe: { label: "אולי", short: "אולי", cls: "st-maybe", confirmed: false },
  off: { label: "לא מגיע/ה", short: "לא", cls: "st-off", confirmed: false },
};
export const STATUS_ORDER = ["come", "shift", "yamam", "tzav8", "notice", "maybe", "off"];

// ===== תאריכים (מחרוזות YYYY-MM-DD, חישוב ב־UTC כדי שלא יזוזו בגלל אזור זמן) =====
const DAY_FULL = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const DAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

export function parseKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export function toKey(date) {
  return date.toISOString().slice(0, 10);
}
export function addDays(key, n) {
  const d = parseKey(key);
  d.setUTCDate(d.getUTCDate() + n);
  return toKey(d);
}
export function dow(key) {
  return parseKey(key).getUTCDay();
}
export function isWeekend(key) {
  const w = dow(key);
  return w === 5 || w === 6;
}
export function dayFull(key) {
  return DAY_FULL[dow(key)];
}
export function dayShort(key) {
  return DAY_SHORT[dow(key)];
}
export function dm(key) {
  const d = parseKey(key);
  return `${d.getUTCDate()}.${d.getUTCMonth() + 1}`;
}
export function rangeKeys(start = SCHEDULE.start, end = SCHEDULE.end) {
  const out = [];
  for (let k = start; k <= end; k = addDays(k, 1)) out.push(k);
  return out;
}
// ===== קבע וסדירים: לא חלק משיבוץ המילואים (לא בסיכומים, בלוח ובחודש קדימה). הנתונים נשמרים =====
// fixed: true = קבע/סדיר, false = לא (גם אם סוג השירות סדיר/קבע), בלי ערך = לפי סוג השירות
export const REGULAR_TYPES = ["סדיר", "קבע"];
export function isFixed(w) {
  return !!w && (w.fixed === true || (w.fixed !== false && REGULAR_TYPES.includes(w.serviceType)));
}
export const isRegular = isFixed;
// עותק לתצוגה בלבד: ימי א׳–ה׳ שאין בהם סימון נראים "מגיע/ה" עם fixed. לא נשמר.
// יום שסומן במפורש (גם "לא מגיע/ה") נשאר כמו שהוא.
export function withFixed(w, from = SCHEDULE.start, to = addDays(todayKey(), 62)) {
  if (!isFixed(w)) return w;
  const days = { ...(w.days || {}) };
  const end = to > SCHEDULE.end ? to : SCHEDULE.end;
  for (let k = from; k <= end; k = addDays(k, 1)) if (dow(k) <= 4 && !days[k]) days[k] = { s: "come", fixed: true };
  return { ...w, days };
}
export function weekStart(key) {
  return addDays(key, -dow(key));
}
export function todayKey() {
  const now = new Date();
  return toKey(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

// ===== עזרים =====
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
export function toast(msg, ms = 2600) {
  let t = document.getElementById("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._h);
  toast._h = setTimeout(() => t.classList.remove("show"), ms);
}
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}
// מספר טלפון ישראלי לפורמט של וואטסאפ (972...)
export function waPhone(phone) {
  let p = String(phone || "").replace(/\D/g, "");
  if (!p) return "";
  if (p.startsWith("00")) p = p.slice(2);
  if (p.startsWith("0")) p = "972" + p.slice(1);
  return p;
}
// טלפון נייד ישראלי (או בינלאומי) לפורמט בינלאומי בלי סימנים: 972501234567. מחזיר "" אם לא תקין.
export function intlPhone(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("0")) d = "972" + d.slice(1);
  else if (d.length === 9 && d.startsWith("5")) d = "972" + d;
  if (d.startsWith("972")) return /^9725\d{8}$/.test(d) ? d : "";
  return d.length >= 10 && d.length <= 15 ? d : "";
}
export function phonePretty(p) {
  const d = String(p || "").replace(/\D/g, "");
  if (/^9725\d{8}$/.test(d)) return `0${d.slice(3, 5)}-${d.slice(5, 8)}-${d.slice(8)}`;
  return p || "";
}
export function waLink(phone, text) {
  const p = waPhone(phone);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}
// קישור לעובד, עם השם כבר ממולא (מספר אישי הוא ממלא בעצמו)
export function workerLink(name) {
  return name ? `${location.origin}/?n=${encodeURIComponent(name)}` : `${location.origin}/`;
}
// מזהה עובד: SHA-256 של שם מלא + מספר אישי
export function normName(s) {
  return String(s || "").replace(/["'׳״`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}
export function normPn(s) {
  return String(s || "").replace(/\D/g, "");
}
export async function workerIdFor(name, pn) {
  const data = new TextEncoder().encode(`miluim|${normName(name)}|${normPn(pn)}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function sortedDays(days) {
  return Object.keys(days || {}).filter((k) => days[k] && days[k].s).sort();
}
export function infoLine() {
  return `שעות העבודה: ${INFO.hours}\nחניה: ${INFO.parking}`;
}
export function nearestWorkday(key) {
  let k = key < SCHEDULE.start ? SCHEDULE.start : key > SCHEDULE.end ? SCHEDULE.end : key;
  return k;
}
