// דף הניהול: כוח אדם, לוח שבועי עם בדיקת תקן, טבלת ימים, הודעות בוקר, זימונים ומשא"ן, צוותים ורמות
import {
  collection, doc, onSnapshot, updateDoc, setDoc, getDoc, deleteField, serverTimestamp, FieldPath, writeBatch,
  arrayUnion, Timestamp, query, orderBy, limit, deleteDoc,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  GoogleAuthProvider, signInWithPopup, signInWithCredential, onAuthStateChanged, signOut,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  db, auth, intlPhone, phonePretty, configMissing, useEmulators, SCHEDULE, INFO, SERVICE_TYPES, STATUSES, STATUS_ORDER,
  rangeKeys, addDays, weekStart, isWeekend, dayFull, dayShort, dm, dow, todayKey, esc, el, toast, copyText,
  waLink, workerLink, sortedDays, normalizeSettings, normName, SOURCES, srcText, fmtTime, isFixed, withFixed, REGULAR_TYPES,
} from "./common.js";
import {
  isConfirmed, dmy, infoLines, weekMessage, summonsMessage, morningMessage, hrRows, hrMessage, commanderSummary,
} from "./messages.js";
import { DEFAULT_TEMPLATES, TEMPLATE_INFO, fmtRanges, rosterMessage, hrWeekMessage, template, fill } from "./templates.js";
import * as flow from "./flow.js";
import { boardProgress, workerBoardState, defaultRange } from "./board.js";
import { sortList, loadSort, saveSort, sortControls } from "./sort.js";
import { APP_VERSION } from "./version.js";

const app = document.getElementById("app");
const whoEl = document.getElementById("who");
const logoutBtn = document.getElementById("logout");
document.getElementById("sub").textContent = `${INFO.unitName} · ${dm(SCHEDULE.start)}–${dm(SCHEDULE.end)} · גרסה ${APP_VERSION}`;

let workers = [];    // פעילים בלבד (בלי מי שבהמתנה): תמונת מצב, לוח, טבלת ימים, דוח
let allWorkers = []; // כולם, כולל בהמתנה: כוח אדם, חיפוש לפי מזהה, ייבוא, ייצוא
let priv = {}; // id -> { personalNumber, phone, pnSrc, phoneSrc, ... }
let settings = normalizeSettings(null);
// בטלפון נפתחת התצוגה המהירה
let tab = typeof window.matchMedia === "function" && window.matchMedia("(max-width: 700px)").matches ? "quick" : "status";
let week = defaultWeek();
let dayView = clampKey(todayKey());
let hrFrom = week;
let hrTo = clampKey(addDays(week, 6));
let bridge = false;
const filt = { q: "", team: "", level: "", type: "", status: "" };
const unsubs = [];
// הרשאות: owner (מוגדר ב־setup) / admin / editor / viewer
let me = { email: "", role: "", uid: "" };
const can = { view: false, edit: false, admin: false };
let accessList = []; // מי שהבעלים נתנו לו גישה לפי מייל
let outbox = [];
let links = {};    // t -> הדף האישי של העובד
let linkPriv = {}; // t -> מספר אישי וטלפון שהעובד הזין
let hrLinks = {};  // מפתח -> הדף של כוח אדם
let hrBoards = {}; // מפתח -> דף אישור הזימונים של כוח אדם (/h/)
let arrivals = {}; // t -> אישור הגעה
let hrReqs = [];
let msgCfg = {};
let cancelCfg = {}; // config/cancel: נוסח הודעת הביטול, ולכל חייל מתי נשלחה ומתי אישר
const ROLE_LABEL = { admin: "מנהל/ת", editor: "עריכה", viewer: "צפייה" };

// דגלי בקרה לכל יום של עובד
const FLAGS = {
  hr: "הועבר למשא״ן",
  sent: "הודעה נשלחה",
  ok: "אישר הגעה",
  rem: "תזכורת בוקר נשלחה",
};

if (configMissing) {
  app.innerHTML = `<div class="card">האתר עוד לא הוגדר. צריך למלא את public/js/config.js (ראו README).</div>`;
} else {
  onAuthStateChanged(auth, async (user) => {
    while (unsubs.length) unsubs.pop()();
    if (!user) return renderLogin();
    const email = (user.email || "").toLowerCase();
    whoEl.textContent = email;
    logoutBtn.classList.remove("hidden");
    me = { email, uid: user.uid, role: "" };
    // הבעלים: מי שכללי האבטחה מכירים כבעלים (המייל נקבע בהעלאה). אחרים: לפי ההרשאה שהבעלים נתנו למייל.
    try {
      await getDoc(doc(db, "ownerCheck", "me"));
      me.role = "owner";
    } catch {
      try {
        const a = await getDoc(doc(db, "access", email));
        me.role = a.exists() ? a.data().role : "";
      } catch (e) {
        console.warn(e);
      }
    }
    if (!["owner", "admin", "editor", "viewer"].includes(me.role)) return renderNoAccess(user);
    can.admin = ["owner", "admin"].includes(me.role);
    can.edit = can.admin || me.role === "editor";
    can.view = true;
    document.body.classList.toggle("ro", !can.edit);
    whoEl.textContent = `${email} · ${me.role === "owner" ? "בעלים" : ROLE_LABEL[me.role]}`;
    if (!can.admin && ["msgs", "teams", "access"].includes(tab)) tab = "status";
    if (me.role !== "owner" && tab === "access") tab = "status";
    app.innerHTML = `<p class="muted">טוען נתונים…</p>`;
    const onErr = (err) => {
      console.error(err);
      app.innerHTML = `<div class="card">אין גישה לנתונים. נסו לרענן את הדף. אם זה חוזר, הריצו שוב את קובץ ההעלאה.</div>`;
    };
    const quiet = (err) => console.warn(err);
    unsubs.push(onSnapshot(collection(db, "workers"), (snap) => {
      allWorkers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      sortWorkers();
      scheduleRender();
      scheduleSync();
      if (me.role === "owner" && !snap.metadata.fromCache) maybeImportSeed(snap.size);
    }, onErr));
    unsubs.push(onSnapshot(doc(db, "settings", "main"), (snap) => {
      settings = normalizeSettings(snap.exists() ? snap.data() : null);
      sortWorkers();
      scheduleRender();
    }, quiet));
    if (can.admin) {
      unsubs.push(onSnapshot(collection(db, "private"), (snap) => {
        priv = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
        scheduleRender();
        scheduleSync();
      }, quiet));
      // מה שהעובדים, כוח אדם והזימונים שלחו מהקישורים נקלט כאן ונכנס לרשומות (flow.sync)
      const mapOf = (snap) => Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
      unsubs.push(onSnapshot(collection(db, "links"), (snap) => { links = mapOf(snap); scheduleSync(); }, quiet));
      unsubs.push(onSnapshot(collection(db, "linkPriv"), (snap) => { linkPriv = mapOf(snap); scheduleSync(); }, quiet));
      unsubs.push(onSnapshot(collection(db, "hrLinks"), (snap) => { hrLinks = mapOf(snap); scheduleSync(); }, quiet));
      unsubs.push(onSnapshot(collection(db, "arrivals"), (snap) => { arrivals = mapOf(snap); scheduleSync(); }, quiet));
      unsubs.push(onSnapshot(collection(db, "hrBoards"), (snap) => { hrBoards = mapOf(snap); scheduleRender(); scheduleSync(); }, quiet));
      if (me.role === "owner") {
        unsubs.push(onSnapshot(collection(db, "access"), (snap) => {
          accessList = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          scheduleRender();
        }, quiet));
      }
      unsubs.push(onSnapshot(query(collection(db, "outbox"), orderBy("createdAt", "desc"), limit(600)), (snap) => {
        outbox = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        scheduleRender();
      }, quiet));
      unsubs.push(onSnapshot(query(collection(db, "hrRequests"), orderBy("createdAt", "desc"), limit(100)), (snap) => {
        hrReqs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        scheduleRender();
        scheduleSync();
      }, quiet));
      unsubs.push(onSnapshot(doc(db, "config", "messaging"), (snap) => {
        msgCfg = snap.exists() ? snap.data() : {};
        scheduleRender();
        scheduleSync();
      }, quiet));
      unsubs.push(onSnapshot(doc(db, "config", "cancel"), (snap) => {
        cancelCfg = snap.exists() ? snap.data() : {};
        scheduleRender();
      }, quiet));
    }
  });
  logoutBtn.onclick = () => signOut(auth);
}

let renderPending = false;
function scheduleRender() {
  // לא לרנדר מתחת לחלון פתוח (כדי שלא ייסגר באמצע עריכה)
  if (document.querySelector(".modal-bg")) { renderPending = true; return; }
  const scroll = document.querySelector(".grid-wrap");
  const pos = scroll ? [scroll.scrollLeft, scroll.scrollTop] : null;
  const active = document.activeElement?.id;
  render();
  const s2 = document.querySelector(".grid-wrap");
  if (pos && s2) [s2.scrollLeft, s2.scrollTop] = pos;
  if (active) document.getElementById(active)?.focus();
}

// מי שהמייל שלו לא ברשימת ההרשאות: אין גישה. הבעלים מוסיפים מיילים בלשונית "הרשאות".
function renderNoAccess(user) {
  app.innerHTML = `<div class="card" style="max-width:460px">
    <h2 style="margin-top:0">אין גישה לחשבון הזה</h2>
    <p>נכנסת בתור <b style="direction:ltr;display:inline-block">${esc(user.email || "")}</b>.</p>
    <p class="muted">הכניסה לדף הניהול רק למיילים שמנהל המערכת הוסיף. אם קיבלת הזמנה למייל אחר, צאו והיכנסו עם החשבון של אותו מייל.</p>
    <button class="btn btn-block" id="out2">יציאה והחלפת חשבון</button></div>`;
  document.getElementById("out2").onclick = () => signOut(auth);
}

// ===== סנכרון: קליטת מה שנשלח מהקישורים (רק מנהל/ת) =====
let syncTimer = null;
let syncing = false;
let syncAgain = false;
function scheduleSync() {
  if (!can.admin) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, 700);
}
async function runSync() {
  if (!can.admin) return;
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    await flow.sync({ workers: allWorkers, priv, links, linkPriv, hrReqs, hrLinks, hrBoards, arrivals, cfg: flow.withDefaults(msgCfg) });
  } catch (e) {
    console.warn("sync", e);
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; scheduleSync(); }
  }
}

// נתוני הפתיחה (33 האנשים) שסקריפט ההעלאה שמר ב־config/seed: נטענים פעם אחת כשאין עדיין עובדים
let seedChecked = false;
async function maybeImportSeed(count) {
  if (seedChecked) return;
  seedChecked = true;
  if (count) return;
  try {
    const s = await getDoc(doc(db, "config", "seed"));
    if (!s.exists() || s.data().importedAt) return;
    const data = JSON.parse(s.data().json || "{}");
    const list = Array.isArray(data) ? data : data.workers;
    if (!Array.isArray(list) || !list.length) return;
    await updateDoc(doc(db, "config", "seed"), { importedAt: serverTimestamp(), importedBy: me.email });
    const { added } = await createWorkers(list);
    toast(`נטענו ${added} עובדים מהרשימה`, 5000);
  } catch (e) {
    console.warn("seed", e);
  }
}

function renderLogin() {
  whoEl.textContent = "";
  logoutBtn.classList.add("hidden");
  app.innerHTML = `<div class="card" style="max-width:420px">
    <p>הכניסה לניהול עם חשבון Google. נכנסים רק מיילים שמנהל המערכת הוסיף.</p>
    <button class="btn btn-primary btn-block" id="login">כניסה עם Google</button></div>`;
  document.getElementById("login").onclick = async () => {
    try {
      const testEmail = new URLSearchParams(location.search).get("testLogin");
      if (useEmulators && testEmail) {
        // רק בבדיקה מקומית מול אמולטור
        const cred = GoogleAuthProvider.credential(JSON.stringify({ sub: "test-" + testEmail, email: testEmail, email_verified: true }));
        await signInWithCredential(auth, cred);
      } else {
        await signInWithPopup(auth, new GoogleAuthProvider());
      }
    } catch (e) {
      console.error(e);
      toast("הכניסה לא הצליחה");
    }
  };
}

// ===== עזרים =====
function clampKey(k) {
  return k < SCHEDULE.start ? SCHEDULE.start : k > SCHEDULE.end ? SCHEDULE.end : k;
}
function teamNames() {
  return settings.teams.map((t) => t.name);
}
function teamOf(name) {
  return settings.teams.find((t) => t.name === name);
}
function teamColor(name) {
  return teamOf(name)?.color || "#64748b";
}
function tag(name, light = false) {
  return name ? `<span class="tag ${light ? "light" : ""}" style="--c:${esc(teamColor(name))}">${esc(name)}</span>` : "";
}
function sortWorkers() {
  const names = teamNames();
  const rank = (r) => { const i = names.indexOf(r); return i === -1 ? names.length : i; };
  allWorkers.sort((a, b) =>
    rank(a.role) - rank(b.role) ||
    String(a.role).localeCompare(String(b.role), "he") ||
    (a.order ?? 999) - (b.order ?? 999) ||
    String(a.name).localeCompare(String(b.name), "he"));
  // שיבוץ מילואים בלבד: בלי מי שבהמתנה ובלי קבע/סדירים (הם נשארים בכוח אדם ובנתונים)
  workers = allWorkers.filter((w) => !w.onHold && !isFixed(w));
}
function groups(list = workers) {
  const map = new Map(teamNames().map((n) => [n, []]));
  for (const w of list) {
    const r = w.role || "ללא צוות";
    if (!map.has(r)) map.set(r, []);
    map.get(r).push(w);
  }
  return [...map.entries()].filter(([, l]) => l.length);
}
function weeksInRange() {
  const out = [];
  for (let w = weekStart(SCHEDULE.start); w <= SCHEDULE.end; w = addDays(w, 7)) out.push(w);
  return out;
}
function defaultWeek() {
  const next = addDays(weekStart(todayKey()), 7);
  const all = weeksInRange();
  if (next < all[0]) return all[0];
  if (next > all[all.length - 1]) return all[all.length - 1];
  return next;
}
function weekLabel(w) {
  return `${dm(w)}–${dm(addDays(w, 6))}`;
}
const fromWorker = (w) => !!w.submittedAt; // מילא/ה מהקישור האישי

// ===== מיון (רק תצוגה) =====
const sortPref = { people: loadSort("people"), status: loadSort("status"), quick: loadSort("quick") };
const tsMs = (t) => (t ? (typeof t.toMillis === "function" ? t.toMillis() : new Date(t).getTime()) || 0 : 0);
function sortInfo(w, needs = false) {
  const li = settings.levels.findIndex((l) => l.name === w.level);
  return {
    filled: fromWorker(w) ? 1 : 0,
    updatedMs: Math.max(tsMs(w.submittedAt), tsMs(w.adminEditedAt), tsMs(w.updatedAt)),
    days: upcomingDays(w).length,
    name: w.name,
    levelRank: li === -1 ? 999 : li,
    needs: needs ? 1 : 0,
    missing: can.admin && (!phoneOf(w) || !pnOf(w)) ? 1 : 0,
    regular: w.serviceType === "סדיר" ? 1 : 0,
  };
}
function bindSort(host, id, page) {
  const sel = host.querySelector(`#${id}`);
  const reg = host.querySelector(`#${id}Reg`);
  if (!sel) return;
  const upd = () => { sortPref[page] = { key: sel.value, regularLast: reg.checked }; saveSort(page, sortPref[page]); render(); };
  sel.onchange = upd;
  reg.onchange = upd;
}
function sourceBadge(w) {
  if (fromWorker(w)) {
    const n = w.submitCount || 1;
    return `<span class="src worker" title="${esc(`נשלח לראשונה ${fmtTime(w.firstSubmittedAt)}`)}">${SOURCES.worker.icon} מילא/ה בעצמו${n > 1 ? ` · ערך ${n - 1}×, אחרון ${esc(fmtTime(w.submittedAt))}` : ` · ${esc(fmtTime(w.submittedAt))}`}</span>`;
  }
  return `<span class="src admin">${SOURCES.admin.icon} הוזן ידנית · טרם מילא/ה</span>`;
}
function phoneOf(w) { return priv[w.id]?.phone || ""; }
function pnOf(w) { return priv[w.id]?.personalNumber || ""; }
function qualBadge(w) {
  const lvl = w.qualLevel ? esc(w.qualLevel) + " " : "";
  if (w.qualified === true) return `<span class="pill ok">${lvl}✓</span>`;
  if (w.qualified === false) return `<span class="pill warn">${lvl}✗</span>`;
  return `<span class="muted">${lvl || "–"}</span>`;
}
function handoverBadge(w) {
  return w.handover ? `<span class="pill ok">✓</span>` : `<span class="muted">–</span>`;
}
async function patch(id, data) {
  if (!can.edit) { toast("אין הרשאת עריכה"); throw new Error("read-only"); }
  try {
    await updateDoc(doc(db, "workers", id), { ...data, adminEditedAt: serverTimestamp(), updatedAt: serverTimestamp() });
  } catch (e) {
    console.error(e);
    toast("השמירה נכשלה");
    throw e;
  }
}
// מסמן דגל בקרה על כמה ימים של עובד בבת אחת
async function setFlag(id, keys, flag, value) {
  if (!keys.length || !can.edit) return;
  const args = [];
  for (const k of keys) args.push(new FieldPath("days", k, flag), value ? true : deleteField());
  args.push("updatedAt", serverTimestamp());
  try {
    await updateDoc(doc(db, "workers", id), ...args);
  } catch (e) {
    console.error(e);
    toast("השמירה נכשלה");
  }
}
function allFlag(w, keys, flag) {
  return keys.length > 0 && keys.every((k) => w.days?.[k]?.[flag]);
}
function selectOfDays(id, value) {
  return `<select id="${id}" style="width:auto">${rangeKeys().map((k) =>
    `<option value="${k}" ${k === value ? "selected" : ""}>${dayShort(k)} ${dm(k)}</option>`).join("")}</select>`;
}
function modal(html, wide = false) {
  const bg = el(`<div class="modal-bg"><div class="modal ${wide ? "wide" : ""}">${html}</div></div>`);
  const close = () => { bg.remove(); if (renderPending) scheduleRender(); };
  bg.onclick = (e) => { if (e.target === bg) close(); };
  bg.close = close;
  document.body.appendChild(bg);
  return bg;
}
// רשומה ידנית ורשומה שהעובד מילא עם אותו שם: מציע מיזוג
function mergeCandidates() {
  const out = [];
  const manual = workers.filter((w) => !fromWorker(w));
  for (const w of workers.filter(fromWorker)) {
    const m = manual.find((x) => normName(x.name) === normName(w.name));
    if (m) out.push({ worker: w, manual: m });
  }
  return out;
}
function duplicatePns() {
  const by = {};
  for (const w of workers) {
    const pn = pnOf(w);
    if (pn) (by[pn] ||= []).push(w);
  }
  return Object.values(by).filter((l) => l.length > 1);
}

// ===== תצוגה ראשית =====
function render() {
  renderPending = false;
  const merges = mergeCandidates();
  const dups = duplicatePns();
  const ready = readyList().length;
  const tabs = [["quick", "📱 מהיר"], ["status", "📋 תמונת מצב"], ["month", "📆 חודש קדימה"], ["board", "📅 לוח שבועי"], ["people", "👥 כוח אדם"], ["grid", "🗓️ טבלת ימים"],
    ...(can.admin ? [["msgs", `💬 הודעות${ready ? ` <span class="badge">${ready}</span>` : ""}`], ["teams", "🏷️ צוותים ורמות"], ["cancel", "🛑 ביטול צווים"]] : []),
    ...(me.role === "owner" ? [["access", "🔑 הרשאות"]] : [])];
  app.innerHTML = `
    ${merges.length && can.edit ? `<div class="card" style="border-color:#f59e0b"><b>מילאו את הטופס ויש להם גם רשומה ידנית</b>
      ${merges.map((m, i) => `<div class="row" style="margin-top:6px"><span>${esc(m.worker.name)}</span><span class="muted">${sortedDays(m.manual.days).length} ימים ידניים · ${sortedDays(m.worker.days).length} מהטופס</span>
        <span class="spacer"></span><button class="btn btn-small btn-primary" data-merge="${i}">מיזוג לרשומה אחת</button></div>`).join("")}
      <div class="muted" style="margin-top:6px">המיזוג שומר את מה שהעובד מילא, ומוסיף את הרמה, התפקיד והימים הידניים שלא מילא.</div></div>` : ""}
    ${dups.length && can.admin ? `<div class="card" style="border-color:#fca5a5"><b>אותו מספר אישי בכמה רשומות</b> (כנראה שם שנכתב אחרת):
      ${dups.map((l) => l.map((w) => esc(w.name)).join(" / ")).join(" · ")}</div>` : ""}
    <div class="row">
      <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "active" : ""}">${l}</button>`).join("")}</div>
      <span class="spacer"></span>
      <button class="btn btn-small" id="csv">ייצוא CSV</button>
      <button class="btn btn-small" id="xlsx">ייצוא Excel</button>
      ${can.admin ? `<button class="btn btn-small" id="backup">גיבוי</button>` : ""}
    </div>
    <div id="tabBody"></div>`;
  app.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));
  app.querySelectorAll("[data-merge]").forEach((b) => (b.onclick = () => mergeRecords(merges[Number(b.dataset.merge)])));
  document.getElementById("csv").onclick = exportCsv;
  document.getElementById("xlsx").onclick = exportXlsx;
  if (can.admin) document.getElementById("backup").onclick = backup;
  const body = document.getElementById("tabBody");
  ({ quick: renderQuick, month: renderMonth, status: renderStatus, board: renderBoard, people: renderPeople, grid: renderGrid, msgs: renderMessaging, teams: renderTeams, cancel: renderCancel, access: renderAccess })[tab](body);
}

async function mergeRecords({ worker: w, manual: m }) {
  if (!confirm(`למזג את הרשומה הידנית של ${m.name} לתוך מה שמילא/ה?`)) return;
  const days = { ...(m.days || {}) };
  for (const [k, v] of Object.entries(w.days || {})) days[k] = v; // מה שהעובד מילא גובר
  const fields = {};
  for (const f of ["title", "secondaryRoles", "level", "serviceType", "order", "handover", "qualified", "qualLevel"]) {
    if (m[f] !== undefined && w[f] === undefined) fields[f] = m[f];
  }
  const note = [w.note, m.note && m.note !== w.note ? `ידני: ${m.note}` : ""].filter(Boolean).join(" · ").slice(0, 500);
  try {
    const b = writeBatch(db);
    b.update(doc(db, "workers", w.id), { ...fields, days, note, mergedFrom: m.id, adminEditedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    const mp = priv[m.id];
    if (mp && (mp.phone || mp.personalNumber)) {
      const keep = {};
      if (mp.phone && !priv[w.id]?.phone) Object.assign(keep, { phone: mp.phone, phoneSrc: mp.phoneSrc || "admin" });
      if (Object.keys(keep).length) b.set(doc(db, "private", w.id), { ...keep, updatedAt: serverTimestamp() }, { merge: true });
    }
    b.delete(doc(db, "workers", m.id));
    b.delete(doc(db, "private", m.id));
    await b.commit();
    toast("מוזג");
  } catch (e) {
    console.error(e);
    toast("המיזוג נכשל");
  }
}

// ===== לוח שבועי עם בדיקת תקן =====
function renderBoard(host) {
  const weeks = weeksInRange();
  const keys = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(week, i)).filter((k) => k >= SCHEDULE.start && k <= SCHEDULE.end);
  const problems = [];
  let days = "";
  const vw = workers.map((w) => withFixed(w)); // קבועים א׳–ה׳ נספרים כמגיעים
  for (const k of keys) {
    const weekend = isWeekend(k);
    const anyone = vw.some((w) => w.days?.[k]?.s);
    if (weekend && !anyone) continue;
    let teamsHtml = "";
    for (const t of settings.teams) {
      const people = vw.filter((w) => w.role === t.name && w.days?.[k]?.s);
      const conf = people.filter((w) => isConfirmed(w.days[k]));
      const req = weekend ? 0 : Number(t.required || 0);
      if (!req && !people.length) continue;
      const short = conf.length < req;
      if (short) problems.push(`${dayFull(k)} ${dm(k)} / ${t.name}: חסרים ${req - conf.length}`);
      teamsHtml += `<div class="bteam ${req ? (short ? "short" : "ok") : ""}" style="border-inline-start:4px solid ${esc(t.color)}">
        <div class="bteam-h"><span>${esc(t.name)}</span><span>${conf.length}${req ? `/${req}` : ""}</span></div>
        ${people.map((w) => { const d = w.days[k]; const st = STATUSES[d.s];
          return `<span class="chip ${isConfirmed(d) ? (d.fixed ? "fixed" : "") : d.s === "off" ? "st-off" : "st-maybe"}" title="${esc(d.fixed ? "נוכח/ת קבוע א׳–ה׳" : srcText(d.src, d.at))}">${d.fixed ? "📌 " : ""}${esc(w.name)}${d.s !== "come" ? ` · ${esc(st?.short || "")}` : ""}${d.ok ? " ✓" : ""}</span>`; }).join("") || `<span class="muted">אין</span>`}
      </div>`;
    }
    days += `<div class="bday"><div class="bday-h"><span>${dayFull(k)} ${dm(k)}</span><span>${vw.filter((w) => isConfirmed(w.days?.[k])).length} מגיעים</span></div>
      <div class="bteams">${teamsHtml || `<span class="muted">אין תקן ואין שיבוצים</span>`}</div></div>`;
  }
  const summary = commanderSummary(vw, week);
  const cards = workers.filter((w) => keys.some((k) => isConfirmed(w.days?.[k])));
  host.innerHTML = `
    <div class="row"><label for="wk" style="margin:0">שבוע:</label>
      <select id="wk" style="width:auto">${weeks.map((w) => `<option value="${w}" ${w === week ? "selected" : ""}>${weekLabel(w)}</option>`).join("")}</select>
      <span class="muted">משמרת אחת ביום, ${esc(INFO.hours)}.</span><span class="spacer"></span>
      <button class="btn btn-primary ed" id="shareRep">שיתוף דוח שבועי</button></div>
    <div class="layout2" style="margin-top:10px">
      <div class="board">${days}</div>
      <div>
        <div class="checks ${problems.length ? "" : "okall"}"><b>בדיקות תקינות</b>
          ${problems.length ? `<div class="muted">${problems.length} חוסרים</div><ul style="padding-inline-start:18px;margin:6px 0">${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : `<div style="color:var(--ok)">כל התקנים מאוישים ✓</div>`}</div>
        <div class="card"><div class="row"><b>סיכום למפקד</b><span class="spacer"></span><button class="btn btn-small" id="copySum">העתקה</button></div>
          <pre style="white-space:pre-wrap;font-family:inherit;margin:8px 0 0;font-size:14px">${summary ? esc(summary) : "אין ימים סגורים בשבוע הזה."}</pre></div>
      </div>
    </div>
    ${can.admin ? "" : "<!--"}<h2>הודעות אישיות לשבוע ${weekLabel(week)}</h2>
    <div class="wcards">${cards.map((w) => {
      const msg = weekMessage(w, week);
      return `<div class="card wcard"><h3>${esc(w.name)} ${tag(w.role, true)}</h3>
        <div class="muted">${keys.filter((k) => isConfirmed(w.days?.[k])).map((k) => `${dayShort(k)} ${dm(k)}${w.days[k].ok ? " ✓" : w.days[k].sent ? " ✉" : ""}`).join(" · ")}</div>
        <div class="row" style="margin-top:8px">
          <a class="btn btn-wa btn-small" target="_blank" rel="noopener" data-wsend="${w.id}" href="${esc(waLink(phoneOf(w), msg))}">וואטסאפ</a>
          <button class="btn btn-small" data-copymsg="${w.id}">העתקה</button>
          ${phoneOf(w) ? "" : `<span class="muted">אין טלפון</span>`}</div></div>`;
    }).join("") || `<p class="muted">אין ימים סגורים בשבוע הזה.</p>`}</div>${can.admin ? "" : "-->"}`;
  host.querySelector("#wk").onchange = (e) => { week = e.target.value; render(); };
  host.querySelector("#shareRep").onclick = () => shareReport(week);
  host.querySelector("#copySum").onclick = async () => { await copyText(summary); toast("הסיכום הועתק"); };
  host.querySelectorAll("[data-wsend]").forEach((a) => (a.onclick = () => {
    const w = allWorkers.find((x) => x.id === a.dataset.wsend);
    setFlag(w.id, keys.filter((k) => isConfirmed(w.days?.[k])), "sent", true);
  }));
  host.querySelectorAll("[data-copymsg]").forEach((b) => (b.onclick = async () => {
    await copyText(weekMessage(allWorkers.find((x) => x.id === b.dataset.copymsg), week));
    toast("ההודעה הועתקה");
  }));
}

// ===== כוח אדם =====
function renderPeople(host) {
  const weekKeys = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(defaultWeek(), i));
  const k = {
    total: workers.length,
    hold: allWorkers.filter((w) => w.onHold).length,
    l3: allWorkers.filter((w) => w.level === "L3").length,
    l2: allWorkers.filter((w) => w.level === "L2").length,
    regular: allWorkers.filter((w) => isFixed(w) && !w.onHold).length,
    secondary: allWorkers.filter((w) => (w.secondaryRoles || []).length).length,
    filled: allWorkers.filter(fromWorker).length,
    notFilled: allWorkers.filter((w) => !fromWorker(w)).length,
    nextWeek: allWorkers.filter((w) => weekKeys.some((d) => isConfirmed(w.days?.[d]))).length,
  };
  const q = filt.q.trim().toLowerCase();
  const filtered = allWorkers.filter((w) =>
    (!q || [w.name, w.role, w.title, ...(w.secondaryRoles || [])].join(" ").toLowerCase().includes(q)) &&
    (!filt.team || w.role === filt.team) &&
    (!filt.level || w.level === filt.level) &&
    (!filt.type || w.serviceType === filt.type) &&
    (!filt.status || (filt.status === "filled" ? fromWorker(w) : !fromWorker(w))));
  const ob = outById();
  const list = sortList(filtered, { ...sortPref.people, info: (w) => sortInfo(w, sortPref.people.key === "needsFirst" && !w.onHold && stagesOf(w, ob).needsApproval) });
  host.innerHTML = `
    <div class="kpis">
      <div class="kpi"><b>${k.total}</b><span>עובדים פעילים</span></div>
      ${k.hold ? `<div class="kpi"><b>${k.hold}</b><span>⏸ בהמתנה</span></div>` : ""}
      <div class="kpi"><b>${k.l3}</b><span>רמה L3</span></div>
      <div class="kpi"><b>${k.l2}</b><span>רמה L2</span></div>
      <div class="kpi"><b>${k.regular}</b><span>קבע/סדיר (לא בשיבוץ)</span></div>
      <div class="kpi"><b>${k.secondary}</b><span>עם תפקיד משני</span></div>
      <div class="kpi good"><b>${k.filled}</b><span>מילאו טופס</span></div>
      <div class="kpi warn"><b>${k.notFilled}</b><span>טרם מילאו</span></div>
      <div class="kpi"><b>${k.nextWeek}</b><span>מגיעים בשבוע ${weekLabel(defaultWeek())}</span></div>
    </div>
    <div class="filters">
      <input id="fq" type="text" placeholder="חיפוש: שם או תפקיד" value="${esc(filt.q)}">
      <select id="fteam"><option value="">כל הצוותים</option>${teamNames().map((t) => `<option ${filt.team === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
      <select id="flevel"><option value="">כל הרמות</option>${settings.levels.map((l) => `<option ${filt.level === l.name ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select>
      <select id="ftype"><option value="">כל סוגי השירות</option>${SERVICE_TYPES.map((t) => `<option ${filt.type === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
      <select id="fstatus"><option value="">כל המקורות</option><option value="filled" ${filt.status === "filled" ? "selected" : ""}>מילאו בעצמם</option><option value="manual" ${filt.status === "manual" ? "selected" : ""}>הוזנו ידנית</option></select>
      ${sortControls("psort", sortPref.people, { admin: can.admin })}
      <span class="spacer"></span>
      <button class="btn btn-primary ed" id="addW">+ הוספת עובד/ת</button>
      <button class="btn ed" id="pasteW">הדבקת רשימה</button>
      <label class="btn ed" style="margin:0;font-weight:600">ייבוא קובץ<input type="file" id="imp" accept=".json,application/json" class="hidden"></label>
    </div>
    <div class="card" style="overflow:auto;padding:0">
      <table class="staff"><thead><tr><th>#</th><th style="text-align:right">שם</th><th>צוות ותפקידים</th><th>רמה</th>${can.admin ? "<th>מ.א.</th><th>טלפון</th>" : ""}<th>מקור ועדכונים</th><th>ימים</th><th>חפיפה</th><th>כשירות</th><th>פעולות</th></tr></thead><tbody>
      ${list.map((w, i) => `<tr class="${w.onHold ? "hold" : ""}">
        <td class="muted">${i + 1}</td>
        <td><a href="#" data-worker="${w.id}" class="wname">${esc(w.name)}</a>${w.onHold ? ` <span class="pill" title="לא מוצג בתמונת המצב, בלוח ובדוח, ולא מקבל קישורים וזימונים">⏸ בהמתנה</span>` : ""} ${w.serviceType === "סדיר" ? `<span class="srv">סדיר</span>` : ""}${isFixed(w) ? ` <span class="pill st-reg" title="לא מוצג/ת בשיבוץ המילואים: לא בסיכומים, בלוח, בטבלת הימים ובחודש קדימה. הנתונים נשמרים">קבע/סדיר · לא בשיבוץ מילואים</span>` : ""}${w.adminLocked ? ` <span title="נעול לעריכה">🔒</span>` : ""}${(w.notesLog || []).length ? ` <span title="הערות צוות" class="muted">💬${w.notesLog.length}</span>` : ""}
          ${w.note ? `<div class="wsub" title="${esc(w.note)}">${esc(w.note.slice(0, 60))}${w.note.length > 60 ? "…" : ""}</div>` : ""}</td>
        <td>${tag(w.role)}${w.title && w.title !== w.role ? ` <span class="tag light" style="--c:#334155">${esc(w.title)}</span>` : ""}
          ${(w.secondaryRoles || []).map((r) => `<span class="tag light" style="--c:#0e7490">+ ${esc(r)}</span>`).join("")}</td>
        <td style="text-align:center">${w.level ? `<span class="lvl ${esc(w.level)}">${esc(w.level)}</span>` : `<span class="muted">–</span>`}</td>
        ${can.admin ? `<td>${pnOf(w) ? `${esc(pnOf(w))} <span class="src ${esc(priv[w.id]?.pnSrc || "")}">${SOURCES[priv[w.id]?.pnSrc]?.icon || ""}</span>` : `<span class="muted">–</span>`}</td>
        <td style="direction:ltr;text-align:right">${esc(phonePretty(phoneOf(w)))}${phoneOf(w) ? ` <span class="src">${SOURCES[priv[w.id]?.phoneSrc]?.icon || ""}</span>` : ""}</td>` : ""}
        <td>${sourceBadge(w)}${w.adminEditedAt ? `<div class="src admin">✎ עריכה ידנית ${esc(fmtTime(w.adminEditedAt))}</div>` : ""}</td>
        <td style="text-align:center">${sortedDays(w.days).filter((d) => isConfirmed(w.days[d])).length}</td>
        <td style="text-align:center;cursor:pointer" data-handover="${w.id}">${handoverBadge(w)}</td>
        <td style="text-align:center">${qualBadge(w)}</td>
        <td><div class="row" style="flex-wrap:nowrap"><button class="btn btn-small" data-worker="${w.id}" title="עריכה">✏️</button>
          <button class="btn btn-small ed" data-lock="${w.id}" title="${w.adminLocked ? "לפתוח לעריכת העובד" : "לנעול לעריכת העובד"}">${w.adminLocked ? "🔓" : "🔒"}</button></div></td>
      </tr>`).join("")}
      </tbody></table>
      ${list.length ? "" : `<p class="muted" style="padding:10px">אין עובדים שמתאימים לסינון.</p>`}
    </div>
    <div class="legend"><span class="src worker">👤 הוזן ע״י העובד/ת מהקישור</span><span class="src admin">✎ הוזן ידנית בניהול</span></div>`;
  const bindF = (id, key) => (host.querySelector(id).oninput = (e) => { filt[key] = e.target.value; render(); });
  bindSort(host, "psort", "people");
  bindF("#fq", "q"); bindF("#fteam", "team"); bindF("#flevel", "level"); bindF("#ftype", "type"); bindF("#fstatus", "status");
  host.querySelectorAll("[data-worker]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openWorker(a.dataset.worker); }));
  host.querySelectorAll("[data-handover]").forEach((td) => (td.onclick = () => {
    const w = allWorkers.find((x) => x.id === td.dataset.handover);
    patch(w.id, { handover: !w.handover });
  }));
  host.querySelectorAll("[data-lock]").forEach((b) => (b.onclick = () => {
    const w = allWorkers.find((x) => x.id === b.dataset.lock);
    patch(w.id, { adminLocked: !w.adminLocked }).then(() => toast(w.adminLocked ? "נפתח לעריכה" : "ננעל לעריכת העובד"));
  }));
  host.querySelector("#addW").onclick = () => openWorker(null);
  host.querySelector("#pasteW").onclick = pasteWorkers;
  host.querySelector("#imp").onchange = importFile;
}

// מה קרה עם העובד/ת עד עכשיו, לפי הסדר
function flowBox(w) {
  const { s } = stagesOf(w, outById());
  return `<div class="flowbox">${STAGES.map(([k, l]) => `<div class="fstep st-${s[k].st}" ${s[k].tip ? `data-tip="${esc(s[k].tip)}"` : ""}><span>${ST_ICON[s[k].st]}</span>${esc(l)}</div>`).join("")}</div>`;
}

function openWorker(id) {
  const isNew = !id;
  const w = isNew ? { name: "", role: teamNames()[0] || "", days: {} } : allWorkers.find((x) => x.id === id);
  if (!w) return;
  const p = (id && priv[id]) || {};
  const check = (cid, on, label) =>
    `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="${cid}" ${on ? "checked" : ""} style="width:auto"> ${label}</label>`;
  const srcLine = (src, at) => (src ? `<div class="src ${esc(src)}">${esc(srcText(src, at))}</div>` : "");
  const m = modal(`
    <h2 style="margin-top:0">${isNew ? "עובד/ת חדש/ה" : esc(w.name)}</h2>
    ${isNew ? "" : `<div style="margin-bottom:6px">${sourceBadge(w)}${w.adminEditedAt ? `<div class="src admin">✎ עריכה ידנית אחרונה ${esc(fmtTime(w.adminEditedAt))}</div>` : ""}</div>`}
    <label for="wn">שם מלא</label><input id="wn" type="text" maxlength="60" value="${esc(w.name)}">
    <div class="row" style="align-items:flex-start">
      <div style="flex:1"><label for="wr">צוות</label><select id="wr">${[...new Set([...teamNames(), w.role].filter(Boolean))].map((t) => `<option ${t === w.role ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
      <div style="flex:1"><label for="wt">תפקיד ראשי</label><input id="wt" type="text" maxlength="40" value="${esc(w.title || "")}" placeholder="למשל: טלס"></div>
    </div>
    <label for="wsec">תפקידים משניים <span class="muted">(מופרדים בפסיק)</span></label><input id="wsec" type="text" maxlength="80" value="${esc((w.secondaryRoles || []).join(", "))}">
    <div class="row" style="align-items:flex-start">
      <div style="flex:1"><label for="wl">רמה</label><select id="wl"><option value="">–</option>${settings.levels.map((l) => `<option ${w.level === l.name ? "selected" : ""} value="${esc(l.name)}">${esc(l.name)} ${esc(l.desc || "")}</option>`).join("")}</select></div>
      <div style="flex:1"><label for="wty">סוג</label><select id="wty"><option value="">–</option>${SERVICE_TYPES.map((t) => `<option ${w.serviceType === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
    </div>
    ${can.admin ? `<div class="row" style="align-items:flex-start">
      <div style="flex:1"><label for="wpn">מספר אישי</label><input id="wpn" type="text" maxlength="20" value="${esc(p.personalNumber || "")}" ${fromWorker(w) ? "readonly title=\"העובד מזין בכניסה. שינוי כאן לא יחליף את הכניסה שלו\"" : ""}>${srcLine(p.pnSrc, p.pnAt)}</div>
      <div style="flex:1"><label for="wp">טלפון</label><input id="wp" type="tel" maxlength="20" value="${esc(phonePretty(p.phone || ""))}" style="direction:ltr;text-align:right">${srcLine(p.phoneSrc, p.phoneAt)}</div>
    </div>` : ""}
    ${check("whand", w.handover, "עבר/ה חפיפה")}
    <div class="row" style="align-items:flex-end">
      <div style="flex:1"><label for="wql">רמת כשירות נדרשת</label><input id="wql" type="text" maxlength="60" value="${esc(w.qualLevel || "")}" placeholder="למשל: הסמכה מלאה"></div>
      <div style="flex:1">${check("wq", w.qualified === true, "מוכשר/ת ברמה הנדרשת")}</div>
    </div>
    <label for="wnote">הערה כללית ${fromWorker(w) ? `<span class="muted">(העובד/ת רואה ועורך/ת אותה)</span>` : ""}</label><textarea id="wnote" maxlength="500">${esc(w.note || "")}</textarea>
    ${isNew ? "" : `<div class="notes"><b>הערות צוות</b> <span class="muted">(רק בניהול, לא מוצג לעובד/ת)</span>
      ${(w.notesLog || []).map((n) => `<div class="note-item"><div>${esc(n.t)}</div><div class="muted">${esc(n.by || "")} · ${esc(fmtTime(n.at))}</div></div>`).join("") || `<div class="muted">אין עדיין</div>`}
      <div class="row ed" style="margin-top:6px;flex-wrap:nowrap"><input id="wnew" type="text" maxlength="300" placeholder="הערה חדשה"><button class="btn btn-small" id="wnadd">הוספה</button></div></div>`}
    ${isNew ? "" : flowBox(w)}
    ${check("wlock", w.adminLocked, "לנעול: העובד/ת לא יוכל/תוכל לשנות ימים מהקישור")}
    ${check("whold", w.onHold, "⏸ בהמתנה: לא מוצג/ת בתמונת המצב, בלוח ובדוח, ולא מקבל/ת קישורים וזימונים")}
    ${check("wfixed", isFixed(w), "קבע/סדיר: לא מוצג/ת בשיבוץ המילואים (סיכומים, לוח, טבלת ימים וחודש קדימה). הנתונים נשמרים")}
    ${w.flow?.approvedAt || w.submittedAt ? check("wopen", w.editOpen, "פתוח לעריכה: העובד/ת יכול/ה לשלוח שינוי אחד בקישור") : ""}
    <div class="row" style="margin-top:12px">
      <button class="btn btn-primary ed" id="wsave">${isNew ? "הוספה" : "שמירה"}</button>
      ${isNew || !can.admin ? "" : `${editLockedW(w) ? "" : `<button class="btn" id="winv">📨 הכנת קישור לשליחה בוואטסאפ</button>`}${w.submittedAt || editLockedW(w) ? `<button class="btn" id="wedit">✏️ קישור לעריכת הימים</button>` : ""}<button class="btn" id="wlink">🔗 העתקת הקישור האישי</button>`}
    </div>
    <div class="row" style="margin-top:10px">${isNew || !can.admin ? "" : `<button class="btn btn-danger btn-small" id="wdel">מחיקה</button>`}<span class="spacer"></span><button class="btn btn-small" id="wclose">סגירה</button></div>`, true);
  m.querySelector("#winv")?.addEventListener("click", () => { m.close(); sendInvites([id]); });
  m.querySelector("#wedit")?.addEventListener("click", () => { m.close(); sendEditLink(id); });
  m.querySelector("#wty").addEventListener("change", (e) => { if (REGULAR_TYPES.includes(e.target.value)) m.querySelector("#wfixed").checked = true; });
  m.querySelector("#wlink")?.addEventListener("click", async () => {
    try {
      const t = await flow.ensureLink(id, flow.withDefaults(msgCfg));
      await copyText(flow.linkUrl(t));
      toast("הקישור האישי הועתק. אפשר לשלוח אותו גם ידנית");
    } catch (e) {
      console.error(e);
      toast(`לא הצליח: ${e.message}`);
    }
  });
  m.querySelector("#wclose").onclick = () => m.close();
  const nadd = m.querySelector("#wnadd");
  if (nadd) nadd.onclick = async () => {
    const t = m.querySelector("#wnew").value.trim();
    if (!t) return;
    try {
      await updateDoc(doc(db, "workers", id), { notesLog: arrayUnion({ t, by: me.email, at: Timestamp.now() }), updatedAt: serverTimestamp() });
      m.close();
      toast("ההערה נוספה");
      openWorker(id);
    } catch (e) {
      console.error(e);
      toast("לא נשמר");
    }
  };
  m.querySelector("#wsave").onclick = async () => {
    const name = m.querySelector("#wn").value.replace(/\s+/g, " ").trim();
    if (!name) return toast("צריך שם");
    const data = {
      name,
      role: m.querySelector("#wr").value,
      title: m.querySelector("#wt").value.trim(),
      secondaryRoles: m.querySelector("#wsec").value.split(/[,،]/).map((s) => s.trim()).filter(Boolean),
      level: m.querySelector("#wl").value,
      serviceType: m.querySelector("#wty").value,
      handover: m.querySelector("#whand").checked,
      qualified: m.querySelector("#wq").checked,
      qualLevel: m.querySelector("#wql").value.trim(),
      note: m.querySelector("#wnote").value.trim(),
      adminLocked: m.querySelector("#wlock").checked,
      onHold: m.querySelector("#whold").checked,
      fixed: m.querySelector("#wfixed").checked,
    };
    if (m.querySelector("#wopen")) data.editOpen = m.querySelector("#wopen").checked;
    const pn = can.admin ? m.querySelector("#wpn").value.trim() : (p.personalNumber || "");
    const rawPhone = can.admin ? m.querySelector("#wp").value.trim() : "";
    const phone = rawPhone ? intlPhone(rawPhone) : "";
    if (rawPhone && !phone) return toast("מספר הטלפון לא תקין");
    try {
      const b = writeBatch(db);
      const ref = isNew ? doc(collection(db, "workers")) : doc(db, "workers", id);
      if (isNew) b.set(ref, { ...data, days: {}, source: "admin", createdAt: serverTimestamp(), updatedAt: serverTimestamp(), adminEditedAt: serverTimestamp() });
      else b.update(ref, { ...data, updatedAt: serverTimestamp(), adminEditedAt: serverTimestamp() });
      const pdata = {};
      if (can.admin && pn !== (p.personalNumber || "")) Object.assign(pdata, { personalNumber: pn, pnSrc: "admin", pnAt: serverTimestamp() });
      if (can.admin && phone !== (p.phone || "")) Object.assign(pdata, { phone, phoneSrc: "admin", phoneAt: serverTimestamp() });
      if (Object.keys(pdata).length) b.set(doc(db, "private", ref.id), { ...pdata, updatedAt: serverTimestamp() }, { merge: true });
      await b.commit();
      m.close();
      toast(isNew ? "נוסף" : "נשמר");
    } catch (e) {
      console.error(e);
      toast("השמירה נכשלה");
    }
  };
  const del = m.querySelector("#wdel");
  if (del) del.onclick = async () => {
    if (!confirm(`למחוק את ${w.name} וכל הימים שלו/ה?`)) return;
    const b = writeBatch(db);
    b.delete(doc(db, "workers", id));
    b.delete(doc(db, "private", id));
    await b.commit();
    m.close();
    toast("נמחק");
  };
}

// ===== טבלת ימים =====
function renderGrid(host) {
  if (!workers.length) {
    host.innerHTML = `<div class="card">עוד אין עובדים. בלשונית "כוח אדם" אפשר לייבא, להדביק רשימה או להוסיף.</div>`;
    return;
  }
  const keys = rangeKeys();
  const today = todayKey();
  const colCls = (k) => [isWeekend(k) ? "wk" : "", dow(k) === 0 ? "wkstart" : "", k === today ? "today-col" : ""].join(" ");
  let h = `<div class="muted" style="margin-bottom:6px">לחיצה על משבצת משנה סטטוס, הערה וסימוני בקרה. 👤 סימן העובד/ת, ✎ הוזן ידנית. ✓ אישר הגעה, ✉ הודעה נשלחה. שורות "סה״כ" סופרות רק ימים סגורים, אדום = מתחת לתקן.</div>
  <div class="grid-wrap"><table class="grid"><thead><tr><th class="namecol">עובד/ת</th><th>רמה</th><th>חפיפה</th><th>כשירות</th>
  ${keys.map((k) => `<th class="${colCls(k)}">${dayShort(k)}<br>${dm(k)}</th>`).join("")}</tr></thead><tbody>`;
  const totals = Object.fromEntries(keys.map((k) => [k, 0]));
  // בכל צוות: מי ששובץ (יום סגור מהיום והלאה, כולל קבועים א׳–ה׳) למעלה, ומי שלא אחריו
  const placed = (w) => keys.some((k) => k >= today && isConfirmed(w.days?.[k]));
  for (const [role, all] of groups(workers.map((w) => withFixed(w, keys[0], keys[keys.length - 1])))) {
    const list = [...all.filter(placed), ...all.filter((w) => !placed(w))];
    const nPlaced = all.filter(placed).length;
    h += `<tr class="rolehead"><td class="namecol" style="border-inline-start:4px solid ${esc(teamColor(role))}">${esc(role)} (${list.length}) <span class="muted" style="font-weight:normal">· שובצו ${nPlaced}</span></td><td colspan="${keys.length + 3}"></td></tr>`;
    const roleCount = Object.fromEntries(keys.map((k) => [k, 0]));
    for (const [i, w] of list.entries()) {
      const sep = i === nPlaced && nPlaced > 0 ? ` class="notplaced-first"` : "";
      h += `<tr${sep} data-row="${w.id}" data-placed="${placed(w) ? 1 : 0}"><td class="namecol"><a href="#" data-worker="${w.id}" class="wname">${esc(w.name)}</a>
        <div class="wsub">${isFixed(w) ? "📌 קבוע א׳–ה׳ · " : ""}${fromWorker(w) ? "👤 מילא/ה" : "✎ ידני"}${pnOf(w) ? "" : " · חסר מ.א."}</div></td>
        <td>${w.level ? `<span class="lvl ${esc(w.level)}">${esc(w.level)}</span>` : ""}</td>
        <td class="cell" data-handover="${w.id}" title="עבר/ה חפיפה">${handoverBadge(w)}</td>
        <td class="cell" data-worker="${w.id}" title="כשירות">${qualBadge(w)}</td>`;
      for (const k of keys) {
        const d = w.days?.[k];
        if (isConfirmed(d)) { roleCount[k]++; totals[k]++; }
        const st = d && STATUSES[d.s];
        const mark = d?.ok ? "✓" : d?.sent ? "✉" : "";
        h += d?.fixed
          ? `<td class="cell ${colCls(k)}" data-cell="${w.id}|${k}" title="נוכח/ת קבוע א׳–ה׳. לחיצה מסמנת יום חריג"><div class="st-fixed">📌</div></td>`
          : `<td class="cell ${colCls(k)}" data-cell="${w.id}|${k}" title="${esc(d ? [srcText(d.src, d.at), d.x].filter(Boolean).join(" · ") : "")}">${st
          ? `<span class="cellsrc">${SOURCES[d.src]?.icon || ""}</span><div class="${st.cls}">${esc(st.short)}${d.x ? "*" : ""}${mark ? `<br>${mark}` : ""}</div>` : ""}</td>`;
      }
      h += `</tr>`;
    }
    const req = Number(teamOf(role)?.required || 0);
    h += `<tr class="count"><td class="namecol">סה״כ ${esc(role)}${req ? ` (תקן ${req})` : ""}</td><td></td><td></td><td></td>${keys.map((k) => {
      const short = req && !isWeekend(k) && roleCount[k] < req;
      return `<td class="${colCls(k)} ${roleCount[k] ? "" : "zero"}" style="${short ? "color:var(--danger);background:#fff1f2" : ""}">${roleCount[k]}</td>`;
    }).join("")}</tr>`;
  }
  h += `<tr class="count"><td class="namecol">סה״כ מגיעים</td><td></td><td></td><td></td>${keys.map((k) => `<td class="${colCls(k)} ${totals[k] ? "" : "zero"}">${totals[k]}</td>`).join("")}</tr>`;
  h += `</tbody></table></div>
  <div class="legend" style="margin-top:8px">${STATUS_ORDER.map((s) => `<span class="pill ${STATUSES[s].cls}">${STATUSES[s].label}</span>`).join("")}<span class="muted">* יש הערה</span></div>`;
  host.innerHTML = h;
  host.querySelectorAll("[data-cell]").forEach((td) => (td.onclick = () => { const [wid, k] = td.dataset.cell.split("|"); openCell(wid, k); }));
  host.querySelectorAll("[data-worker]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openWorker(a.dataset.worker); }));
  host.querySelectorAll("[data-handover]").forEach((td) => (td.onclick = () => {
    const w = allWorkers.find((x) => x.id === td.dataset.handover);
    patch(w.id, { handover: !w.handover });
  }));
}

function openCell(id, k) {
  const w = allWorkers.find((x) => x.id === id);
  if (!w) return;
  const cur = w.days?.[k] || {};
  let chosen = cur.s || "";
  const m = modal(`
    <h2 style="margin-top:0">${esc(w.name)} · ${dayFull(k)} ${dm(k)}</h2>
    ${cur.s ? `<div class="src ${esc(cur.src || "")}">${esc(srcText(cur.src, cur.at))}</div>` : ""}
    <div class="statuses">
      <button data-s="" class="${chosen ? "" : "on"}">ריק</button>
      ${STATUS_ORDER.map((s) => `<button data-s="${s}" class="${STATUSES[s].cls} ${chosen === s ? "on" : ""}">${STATUSES[s].label}</button>`).join("")}
    </div>
    <label for="cx">טקסט חופשי <span class="muted">(למשל: מ־11:00)</span></label>
    <input id="cx" type="text" maxlength="80" value="${esc(cur.x || "")}">
    <div style="margin-top:8px">${Object.entries(FLAGS).map(([f, l]) =>
      `<label style="display:flex;gap:8px;align-items:center;font-weight:400;margin:4px 0"><input type="checkbox" data-flag="${f}" ${cur[f] ? "checked" : ""} style="width:auto">${l}</label>`).join("")}</div>
    <div class="row" style="margin-top:12px"><button class="btn btn-primary ed" id="csave">שמירה</button><button class="btn" id="ccancel">ביטול</button></div>`);
  m.querySelectorAll("[data-s]").forEach((b) => (b.onclick = () => {
    chosen = b.dataset.s;
    m.querySelectorAll("[data-s]").forEach((x) => x.classList.toggle("on", x === b));
  }));
  m.querySelector("#ccancel").onclick = () => m.close();
  m.querySelector("#csave").onclick = async () => {
    const x = m.querySelector("#cx").value.trim();
    let val = deleteField();
    if (chosen) {
      const same = chosen === cur.s && x === (cur.x || "");
      // אם רק דגלי הבקרה השתנו, המקור נשאר כמו שהיה
      val = same ? { s: chosen, src: cur.src || "admin", ...(cur.at ? { at: cur.at } : {}) } : { s: chosen, src: "admin", at: serverTimestamp() };
      if (x) val.x = x;
      m.querySelectorAll("[data-flag]").forEach((c) => { if (c.checked) val[c.dataset.flag] = true; });
    }
    try {
      await updateDoc(doc(db, "workers", id), new FieldPath("days", k), val, "updatedAt", serverTimestamp(), "adminEditedAt", serverTimestamp());
      m.close();
    } catch (e) {
      console.error(e);
      toast("השמירה נכשלה");
    }
  };
}

// ===== ביטול צווים: כל הצווים מ-1.1 (כולל) בוטלו. הודעה לכל חייל, ומעקב מי קיבל ומי אישר =====
// ההודעות לא יוצאות לבד: לוחצים על וואטסאפ ושולחים. שום יום של חייל לא משתנה כאן.
const CANCEL_FROM = "2027-01-01";
const CANCEL_TPL = "שלום {שם},\nרציתי לעדכן שבוטלו כל צווי המילואים, ולכן כל הצווים שתואמו החל מ-1.1 (כולל) מבוטלים. אנו מתנצלים על השינוי.\nתודה רבה על ההירתמות. אנחנו מקווים מאוד שבעתיד ייפתחו שוב צווים ונשוב לתוכנית ההכשרה והריענון.\nנא לאשר קבלה בתגובה להודעה.\nמעבדת האמשט\"";
let cFilter = "";
let cSearch = "";
const cancelTpl = () => (typeof cancelCfg.template === "string" && cancelCfg.template.trim() ? cancelCfg.template : CANCEL_TPL);
const cancelText = (w) => fill(cancelTpl(), { שם: firstOf(w.name), שם_מלא: w.name });
const cancelOf = (id) => (cancelCfg.items || {})[id] || {};
const cancelDays = (w) => sortedDays(w.days).filter((k) => k >= CANCEL_FROM && isConfirmed(w.days[k]));
function cancelMark(id, fields) {
  return setDoc(doc(db, "config", "cancel"), { items: { [id]: fields }, updatedAt: serverTimestamp() }, { merge: true })
    .catch((e) => { console.error(e); toast("השמירה נכשלה"); });
}
function renderCancel(host) {
  const rows = allWorkers.map((w) => ({ w, days: cancelDays(w), c: cancelOf(w.id) }))
    .sort((a, b) => (b.days.length > 0) - (a.days.length > 0) || a.w.name.localeCompare(b.w.name, "he"));
  const sent = (r) => !!r.c.sentAt;
  const acked = (r) => !!r.c.ackAt;
  const filters = {
    "": [`כולם (${rows.length})`, () => true],
    order: [`רק מי שיש לו צו מ-1.1 (${rows.filter((r) => r.days.length).length})`, (r) => r.days.length > 0],
    notsent: [`עוד לא נשלח (${rows.filter((r) => !sent(r)).length})`, (r) => !sent(r)],
    waiting: [`נשלח ועוד לא אישר (${rows.filter((r) => sent(r) && !acked(r)).length})`, (r) => sent(r) && !acked(r)],
    acked: [`אישרו (${rows.filter(acked).length})`, acked],
  };
  const q = normName(cSearch);
  const list = rows.filter(filters[cFilter]?.[1] || (() => true)).filter((r) => !q || normName(r.w.name).includes(q));
  const nOrder = rows.filter((r) => r.days.length).length;
  host.innerHTML = `
    <div class="card">
      <b>🛑 ביטול צווים מ-1.1 (כולל)</b>
      <div class="muted">כל מי שבמערכת מופיע כאן. לוחצים "וואטסאפ", ההודעה נפתחת עם השם, ושם לוחצים שליחה. הלחיצה מסמנת "נשלח" עם השעה. כשהחייל עונה, מסמנים "אישר". שום יום של חייל לא משתנה כאן.</div>
      <div class="kpis" style="margin-top:8px">
        <div class="kpi"><b>${rows.length}</b><span>במערכת</span></div>
        <div class="kpi"><b>${nOrder}</b><span>עם צו מ-1.1</span></div>
        <div class="kpi ${rows.filter(sent).length === rows.length && rows.length ? "good" : ""}"><b>${rows.filter(sent).length}<small>/${rows.length}</small></b><span>נשלחו</span></div>
        <div class="kpi ${rows.filter(acked).length && rows.filter(acked).length === rows.filter(sent).length ? "good" : ""}"><b>${rows.filter(acked).length}<small>/${rows.filter(sent).length}</small></b><span>אישרו</span></div>
      </div>
    </div>
    <details class="card" id="ctplbox"><summary><b>נוסח ההודעה</b> <span class="muted">(אפשר לערוך. {שם} = שם פרטי, {שם_מלא} = שם מלא)</span></summary>
      <textarea id="ctpl" style="width:100%;min-height:170px;margin-top:6px">${esc(cancelTpl())}</textarea>
      <div class="row" style="gap:8px;margin-top:6px"><button class="btn btn-primary" id="ctplsave">שמירת הנוסח</button><button class="btn" id="ctplreset">חזרה לנוסח המקורי</button></div>
    </details>
    <div class="qtools">
      <input id="csearch" type="search" placeholder="חיפוש לפי שם" value="${esc(cSearch)}">
      <select id="cf">${Object.entries(filters).map(([k, [l]]) => `<option value="${k}" ${cFilter === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
    </div>
    <div class="muted" style="margin:6px 2px">${list.length} מתוך ${rows.length}</div>
    <div class="clist">${list.map((r) => {
      const { w, days, c } = r;
      const ph = phoneOf(w);
      const text = cancelText(w);
      return `<div class="ccard ${c.ackAt ? "acked" : c.sentAt ? "sent" : ""}" data-c="${w.id}">
        <div class="qhead"><b class="qname">${esc(w.name)}</b>${tag(w.role, true)}${isFixed(w) ? `<span class="pill st-fixed">📌 קבע/סדיר</span>` : ""}${w.onHold ? `<span class="pill">בהמתנה</span>` : ""}</div>
        <div class="cmeta">${days.length ? `<span class="pill bad ctag">🛑 יש צו מ-1.1 · ${days.length} ימים: ${esc(fmtRanges(days))}</span>` : `<span class="pill">אין ימים מ-1.1</span>`}
          <span class="muted" style="direction:ltr;display:inline-block">${ph ? esc(phonePretty(ph)) : ""}</span>${ph ? "" : `<span class="flag-req">אין טלפון</span>`}</div>
        <div class="cstate">${c.sentAt ? `<span class="pill ok">✉ נשלח ${esc(fmtTime(c.sentAt))}</span>` : `<span class="pill warn">עוד לא נשלח</span>`}
          ${c.ackAt ? `<span class="pill ok">✓ אישר ${esc(fmtTime(c.ackAt))}</span>` : c.sentAt ? `<span class="pill warn">⏳ ממתין לאישור</span>` : ""}</div>
        <div class="qact">
          ${ph ? `<a class="btn btn-wa" target="_blank" rel="noopener" data-csend="${w.id}" href="${esc(waLink(ph, text))}">📤 וואטסאפ</a>` : `<button class="btn" disabled>📤 וואטסאפ</button>`}
          <button class="btn" data-ccopy="${w.id}">העתקה</button>
          ${c.sentAt ? `<button class="btn btn-small" data-cunsent="${w.id}">ביטול סימון נשלח</button>` : `<button class="btn btn-small" data-csent="${w.id}">סימון נשלח</button>`}
          <button class="btn ${c.sentAt && !c.ackAt ? "btn-primary" : ""}" data-cack="${w.id}">${c.ackAt ? "ביטול סימון אישר" : "✓ אישר"}</button>
        </div>
        <details><summary class="muted">הטקסט</summary><div class="qtext">${esc(text)}</div></details>
      </div>`;
    }).join("") || `<p class="muted">אין חיילים${cFilter || cSearch ? " שמתאימים לסינון" : ""}.</p>`}</div>`;
  const s = host.querySelector("#csearch");
  s.oninput = () => { cSearch = s.value; const pos = s.selectionStart; render(); const n = document.getElementById("csearch"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
  host.querySelector("#cf").onchange = (e) => { cFilter = e.target.value; render(); };
  host.querySelector("#ctplsave").onclick = async () => {
    const t = host.querySelector("#ctpl").value;
    await setDoc(doc(db, "config", "cancel"), { template: t.trim() ? t : CANCEL_TPL, updatedAt: serverTimestamp(), updatedBy: me.email }, { merge: true })
      .then(() => toast("הנוסח נשמר")).catch((e) => { console.error(e); toast("השמירה נכשלה"); });
  };
  host.querySelector("#ctplreset").onclick = () => { host.querySelector("#ctpl").value = CANCEL_TPL; };
  host.querySelectorAll("[data-csend]").forEach((a) => a.addEventListener("click", () => {
    const id = a.dataset.csend;
    if (!cancelOf(id).sentAt) cancelMark(id, { sentAt: serverTimestamp(), sentBy: me.email });
  }));
  host.querySelectorAll("[data-ccopy]").forEach((b) => (b.onclick = async () => {
    const w = allWorkers.find((x) => x.id === b.dataset.ccopy);
    if (!w) return;
    await copyText(cancelText(w));
    toast("ההודעה הועתקה. אחרי ששלחת, לוחצים \"סימון נשלח\"");
  }));
  host.querySelectorAll("[data-csent]").forEach((b) => (b.onclick = () => cancelMark(b.dataset.csent, { sentAt: serverTimestamp(), sentBy: me.email })));
  host.querySelectorAll("[data-cunsent]").forEach((b) => (b.onclick = () => {
    if (confirm("לבטל את הסימון שההודעה נשלחה?")) cancelMark(b.dataset.cunsent, { sentAt: deleteField(), sentBy: deleteField() });
  }));
  host.querySelectorAll("[data-cack]").forEach((b) => (b.onclick = () => {
    const id = b.dataset.cack;
    if (cancelOf(id).ackAt) {
      if (confirm("לבטל את הסימון שהחייל אישר?")) cancelMark(id, { ackAt: deleteField(), ackBy: deleteField() });
    } else cancelMark(id, { ackAt: serverTimestamp(), ackBy: me.email });
  }));
}

// ===== צוותים ורמות =====
function renderTeams(host) {
  const teams = structuredClone(settings.teams);
  const levels = structuredClone(settings.levels);
  const original = settings.teams.map((t) => t.name);
  const draw = () => {
    host.innerHTML = `
      <div class="card"><div class="row"><b>צוותים ותקן יומי</b><span class="spacer"></span><button class="btn btn-small btn-primary" id="tadd">+ צוות</button></div>
        <div class="muted">התקן = כמה אנשים צריך מהצוות בכל יום עבודה (א׳–ה׳). הלוח השבועי מסמן באדום כשחסר.</div>
        <table class="staff" style="margin-top:8px"><thead><tr><th style="text-align:right">שם</th><th>צבע</th><th>תקן יומי</th><th>עובדים</th><th></th></tr></thead><tbody>
        ${teams.map((t, i) => `<tr><td><input type="text" data-tn="${i}" value="${esc(t.name)}" maxlength="40"></td>
          <td style="text-align:center"><input type="color" data-tc="${i}" value="${esc(t.color || "#64748b")}" style="width:46px;height:32px;border:0;background:none"></td>
          <td style="text-align:center"><input type="number" min="0" max="20" data-tr="${i}" value="${Number(t.required || 0)}" style="width:70px"></td>
          <td style="text-align:center">${allWorkers.filter((w) => w.role === original[i]).length}</td>
          <td><button class="btn btn-small btn-danger" data-tdel="${i}">מחיקה</button></td></tr>`).join("")}
        </tbody></table></div>
      <div class="card"><div class="row"><b>רמות</b><span class="spacer"></span><button class="btn btn-small btn-primary" id="ladd">+ רמה</button></div>
        <table class="staff" style="margin-top:8px"><thead><tr><th style="text-align:right">שם</th><th>תיאור</th><th>עובדים</th><th></th></tr></thead><tbody>
        ${levels.map((l, i) => `<tr><td><input type="text" data-ln="${i}" value="${esc(l.name)}" maxlength="10"></td>
          <td><input type="text" data-ld="${i}" value="${esc(l.desc || "")}" maxlength="30"></td>
          <td style="text-align:center">${allWorkers.filter((w) => w.level === l.name).length}</td>
          <td><button class="btn btn-small btn-danger" data-ldel="${i}">מחיקה</button></td></tr>`).join("")}
        </tbody></table></div>
      <button class="btn btn-primary" id="tsave">שמירת צוותים ורמות</button>`;
    host.querySelectorAll("[data-tn]").forEach((x) => (x.oninput = () => (teams[x.dataset.tn].name = x.value.trim())));
    host.querySelectorAll("[data-tc]").forEach((x) => (x.oninput = () => (teams[x.dataset.tc].color = x.value)));
    host.querySelectorAll("[data-tr]").forEach((x) => (x.oninput = () => (teams[x.dataset.tr].required = Number(x.value) || 0)));
    host.querySelectorAll("[data-ln]").forEach((x) => (x.oninput = () => (levels[x.dataset.ln].name = x.value.trim())));
    host.querySelectorAll("[data-ld]").forEach((x) => (x.oninput = () => (levels[x.dataset.ld].desc = x.value.trim())));
    host.querySelectorAll("[data-tdel]").forEach((b) => (b.onclick = () => { teams.splice(Number(b.dataset.tdel), 1); original.splice(Number(b.dataset.tdel), 1); draw(); }));
    host.querySelectorAll("[data-ldel]").forEach((b) => (b.onclick = () => { levels.splice(Number(b.dataset.ldel), 1); draw(); }));
    host.querySelector("#tadd").onclick = () => { teams.push({ name: "צוות חדש", color: "#64748b", required: 0 }); original.push(null); draw(); };
    host.querySelector("#ladd").onclick = () => { levels.push({ name: "", desc: "" }); draw(); };
    host.querySelector("#tsave").onclick = async () => {
      const t2 = teams.filter((t) => t.name);
      const l2 = levels.filter((l) => l.name);
      try {
        const b = writeBatch(db);
        b.set(doc(db, "settings", "main"), { teams: t2, levels: l2, updatedAt: serverTimestamp() });
        // שינוי שם של צוות: מעדכן גם את העובדים שבו
        teams.forEach((t, i) => {
          const old = original[i];
          if (old && t.name && old !== t.name) {
            for (const w of allWorkers.filter((x) => x.role === old)) b.update(doc(db, "workers", w.id), { role: t.name, updatedAt: serverTimestamp() });
          }
        });
        await b.commit();
        toast("נשמר");
      } catch (e) {
        console.error(e);
        toast("השמירה נכשלה");
      }
    };
  };
  draw();
}

// ===== הוספה, הדבקה וייבוא =====
function newWorkerDoc(w) {
  const d = {
    name: String(w.name).slice(0, 60),
    role: String(w.role || "").slice(0, 40),
    note: String(w.note || "").slice(0, 500),
    days: w.days || {},
    source: "admin",
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(), adminEditedAt: serverTimestamp(),
  };
  if (typeof w.order === "number") d.order = w.order;
  if (w.title) d.title = String(w.title).slice(0, 40);
  if (Array.isArray(w.secondaryRoles)) d.secondaryRoles = w.secondaryRoles.map(String);
  if (w.level) d.level = String(w.level);
  if (w.serviceType) d.serviceType = String(w.serviceType);
  if (w.onHold === true) d.onHold = true;
  if (w.qualLevel) d.qualLevel = String(w.qualLevel).slice(0, 60);
  return d;
}

// יוצר עובדים ידניים (ומסמך פרטים אישיים אם יש טלפון/מ.א.). מדלג על שמות שכבר קיימים.
async function createWorkers(list) {
  const existing = new Set(allWorkers.map((w) => normName(w.name)));
  let added = 0;
  const skipped = [];
  let batch = writeBatch(db), ops = 0;
  for (const w of list) {
    const name = String(w.name || "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    if (existing.has(normName(name))) {
      // כבר מילא/ה בעצמו/ה: משלימים רק פרטי ניהול חסרים (תפקיד, רמה...). מה שהעובד/ת מילא/ה לא משתנה.
      const cur = allWorkers.find((x) => normName(x.name) === normName(name));
      const add = {};
      for (const f of ["title", "secondaryRoles", "level", "serviceType", "order"]) {
        if (w[f] !== undefined && w[f] !== "" && cur[f] === undefined) add[f] = w[f];
      }
      const ph = intlPhone(w.phone);
      if (ph && !priv[cur.id]?.phone) {
        batch.set(doc(db, "private", cur.id), { phone: ph, phoneSrc: "admin", phoneAt: serverTimestamp(), updatedAt: serverTimestamp() }, { merge: true });
        ops++;
        add.__phone = true;
      }
      const filledPhone = !!add.__phone;
      delete add.__phone;
      if (fromWorker(cur) && Object.keys(add).length) {
        batch.update(doc(db, "workers", cur.id), { ...add, adminEditedAt: serverTimestamp(), updatedAt: serverTimestamp() });
        ops++;
        skipped.push(`${name} (הושלמו פרטי ניהול)`);
      } else skipped.push(filledPhone ? `${name} (נוסף טלפון)` : name);
      continue;
    }
    existing.add(normName(name));
    const days = {};
    for (const [k, v] of Object.entries(w.days || {})) {
      if (k < SCHEDULE.start || k > SCHEDULE.end || !STATUSES[v?.s]) continue;
      days[k] = { s: v.s, src: "admin", at: serverTimestamp(), ...(v.x ? { x: String(v.x) } : {}) };
    }
    const ref = doc(collection(db, "workers"));
    batch.set(ref, newWorkerDoc({ ...w, name, days }));
    ops++;
    if (w.phone || w.personalNumber) {
      const p = { updatedAt: serverTimestamp() };
      if (intlPhone(w.phone)) Object.assign(p, { phone: intlPhone(w.phone), phoneSrc: "admin", phoneAt: serverTimestamp() });
      if (w.personalNumber) Object.assign(p, { personalNumber: String(w.personalNumber).slice(0, 20), pnSrc: "admin", pnAt: serverTimestamp() });
      batch.set(doc(db, "private", ref.id), p);
      ops++;
    }
    added++;
    if (ops > 400) { await batch.commit(); batch = writeBatch(db); ops = 0; }
  }
  if (ops) await batch.commit();
  return { added, skipped };
}

// הדבקה חופשית: שורה לכל עובד. "שם, צוות, טלפון" (פסיק או טאב), או שורת צוות ואחריה שמות.
export function parseList(text, teams = teamNames()) {
  const out = [];
  let currentTeam = "";
  const asTeam = (t) => {
    const s = t.replace(/[:׃]$/, "").trim();
    return teams.find((x) => x === s) || teams.find((x) => s.length > 2 && (x.startsWith(s.slice(0, 3)) || s.startsWith(x.slice(0, 3)))) || "";
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(\d+[.)]|[•*\-–])\s*/, "").trim();
    if (!line) continue;
    const parts = line.split(/\t|,|;|\|/).map((s) => s.trim()).filter(Boolean);
    if (parts.length === 1 && /[:׃]$/.test(parts[0]) || (parts.length === 1 && teams.includes(parts[0]))) {
      currentTeam = asTeam(parts[0]) || parts[0].replace(/[:׃]$/, "");
      continue;
    }
    const w = { name: "", role: currentTeam, phone: "", level: "" };
    for (const p of parts) {
      const digits = p.replace(/\D/g, "");
      if (digits.length >= 9 && /^[\d\s+\-()]+$/.test(p)) w.phone = p;
      else if (/^L\d$/i.test(p)) w.level = p.toUpperCase();
      else if (!w.name) w.name = p;
      else if (asTeam(p)) w.role = asTeam(p);
    }
    if (w.name) out.push(w);
  }
  return out;
}

function pasteWorkers() {
  const m = modal(`<h2 style="margin-top:0">הדבקת רשימת עובדים</h2>
    <div class="muted">שורה לכל עובד/ת: שם מלא, צוות, טלפון, רמה (פסיק או טאב ביניהם, רק השם חובה). אפשר גם שורת צוות עם נקודתיים ("טלסים:") ומתחתיה שמות. אפשר להדביק ישר מאקסל.</div>
    <textarea id="plist" style="min-height:180px;margin-top:8px" placeholder="טלסים:&#10;דני מויאל, 050-0000000, L2&#10;מתעדפים:&#10;עידו לבנה"></textarea>
    <div class="muted" id="ppreview"></div>
    <div class="row" style="margin-top:10px"><button class="btn btn-primary" id="padd">הוספה</button><button class="btn" id="pcancel">ביטול</button></div>`, true);
  const ta = m.querySelector("#plist");
  ta.oninput = () => {
    const list = parseList(ta.value);
    m.querySelector("#ppreview").textContent = list.length ? `יתווספו ${list.length}: ${list.map((w) => w.name + (w.role ? ` (${w.role})` : "")).join(", ")}` : "";
  };
  m.querySelector("#pcancel").onclick = () => m.close();
  m.querySelector("#padd").onclick = async () => {
    const list = parseList(ta.value);
    if (!list.length) return toast("לא זיהיתי שמות");
    const { added, skipped } = await createWorkers(list);
    m.close();
    toast(`נוספו ${added}${skipped.length ? `, כבר קיימים: ${skipped.join(", ")}` : ""}`, 5000);
  };
}

async function importFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.workers;
    if (!Array.isArray(list)) throw new Error("bad format");
    const { added, skipped } = await createWorkers(list);
    toast(`יובאו ${added} עובדים${skipped.length ? `, דולגו (כבר קיימים): ${skipped.join(", ")}` : ""}`, 5000);
  } catch (err) {
    console.error(err);
    toast("הקובץ לא תקין");
  } finally {
    e.target.value = "";
  }
}

// ===== ייצוא וגיבוי =====
function tableRows() {
  const keys = rangeKeys();
  const header = ["צוות", "שם", "תפקיד", "תפקידים משניים", "רמה", "סוג", "מספר אישי", "טלפון", "מקור", "עדכון אחרון של העובד", "חפיפה", "רמת כשירות", "מוכשר/ת",
    ...keys.map((k) => `${dayShort(k)} ${dm(k)}`), "הערות"];
  const rows = allWorkers.map((w) => [
    w.role || "", w.name || "", w.title || "", (w.secondaryRoles || []).join(", "), w.level || "", w.serviceType || "",
    pnOf(w), phoneOf(w), fromWorker(w) ? "מילא/ה בעצמו" : "הוזן ידנית", fromWorker(w) ? fmtTime(w.submittedAt) : "",
    w.handover ? "כן" : "לא", w.qualLevel || "", w.qualified === true ? "כן" : w.qualified === false ? "לא" : "",
    ...keys.map((k) => {
      const d = w.days?.[k];
      if (!d?.s) return "";
      return [STATUSES[d.s]?.label || d.s, d.x || "", d.src === "worker" ? "(עובד)" : "(ידני)", d.ok ? "אישר" : ""].filter(Boolean).join(" ");
    }),
    w.note || "",
  ]);
  const pad = Array(13).fill("");
  pad[1] = "סה״כ מגיעים";
  const count = [...pad, ...keys.map((k) => workers.filter((w) => isConfirmed(w.days?.[k])).length), ""];
  return [header, ...rows, count];
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function downloadCsv(data, name) {
  const csv = data.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  download(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }), name);
}
function exportCsv() {
  downloadCsv(tableRows(), `שיבוץ מילואים ${todayKey()}.csv`);
}
function backup() {
  const plain = (v) => (v && typeof v.toDate === "function" ? v.toDate().toISOString() : v);
  const clean = (o) => JSON.parse(JSON.stringify(o, (k, v) => plain(v)));
  const data = { exportedAt: new Date().toISOString(), settings: clean(settings), workers: allWorkers.map((w) => clean({ ...w, private: priv[w.id] || {} })) };
  download(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), `גיבוי שיבוץ מילואים ${todayKey()}.json`);
}
function loadSheetJs() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    s.onload = () => res(window.XLSX);
    s.onerror = rej;
    document.head.appendChild(s);
  });
}
async function exportXlsx() {
  try {
    const XLSX = await loadSheetJs();
    const ws = XLSX.utils.aoa_to_sheet(tableRows());
    ws["!cols"] = [{ wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 6 }, { wch: 8 }, { wch: 11 }, { wch: 13 }];
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, "שיבוץ");
    XLSX.writeFile(wb, `שיבוץ מילואים ${todayKey()}.xlsx`);
  } catch (e) {
    console.error(e);
    toast("לא הצלחתי לטעון את Excel, מוריד CSV במקום");
    exportCsv();
  }
}

// ===== הודעות: נוצרות כאן, ונשלחות בלחיצה מהוואטסאפ של המנהל/ת =====
// אין שליחה אוטומטית (בגרסה החינמית אין שרת). כל הודעה מחכה ברשימה "לשליחה":
// לחיצה פותחת את הוואטסאפ עם המספר והטקסט, ואחרי שליחה שם היא מסומנת כאן כנשלחה.
const OUT_STATUS = {
  ready: ["מוכן לשליחה", "warn"], sent: ["נשלח", "ok"], failed: ["אין טלפון", "bad"], cancelled: ["בוטל", ""],
};
const TYPE_LABEL = {
  invite: "קישור לעובד", edit: "קישור לעריכה", summons: "זימון לעובד", hrOkSoldier: "זימון אושר לחייל", hr: "כוח אדם", hrBoard: "דף זימונים לכוח אדם", cmd: "מפקד", daily: "סיכום ערב", eve: "תזכורת ערב", test: "בדיקה",
};
function outboxStatusText(o) {
  if (!o) return "עוד לא נוצר";
  return OUT_STATUS[o.status]?.[0] || o.status;
}
function outboxPill(o) {
  if (!o) return `<span class="muted">–</span>`;
  return `<span class="pill ${OUT_STATUS[o.status]?.[1] || ""}" title="${esc(o.lastError || "")}">${esc(outboxStatusText(o))}</span>`;
}
const outById = () => Object.fromEntries(outbox.map((o) => [o.id, o]));
const outOk = (o) => o && o.status === "sent";
const outBad = (o) => o && ["failed", "cancelled"].includes(o.status);
// הודעות למפקד ולערב לא מוצגות יותר לשליחה (גרסה 2.6.1). הן לא נמחקות, רק מוסתרות
const HIDDEN_OUT = new Set(["cmd", "eve", "daily"]);
const readyList = () => outbox.filter((o) => o.status === "ready" && !HIDDEN_OUT.has(o.type))
  .sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
// כפתור שפותח את הוואטסאפ עם ההודעה, ומסמן אותה כנשלחה
const waBtn = (o, label = "📤 שליחה בוואטסאפ") =>
  `<a class="btn btn-small btn-wa" target="_blank" rel="noopener" data-send="${esc(o.id)}" href="${esc(waLink(o.to, o.text || ""))}">${label}</a>`;
function bindSend(host, after) {
  host.querySelectorAll("[data-send]").forEach((a) => a.addEventListener("click", () => {
    after?.(a);
    flow.markSent(a.dataset.send, me.email).catch((e) => { console.error(e); toast("לא סומן כנשלח"); });
  }));
}
// חלון עם כל ההודעות שמוכנות לשליחה, אחת אחרי השנייה
function openSendQueue() {
  const list = readyList();
  if (!list.length) return toast("אין הודעות שמחכות לשליחה");
  const m = modal(`<h2 style="margin-top:0">הודעות לשליחה (${list.length})</h2>
    <div class="muted">לוחצים על כל הודעה: הוואטסאפ נפתח עם המספר ועם הטקסט, ושם לוחצים שליחה. כאן ההודעה מסומנת כנשלחה.</div>
    <table class="staff" style="margin-top:8px"><tbody>
    ${list.map((o) => `<tr><td>${esc(TYPE_LABEL[o.type] || o.type)}</td><td>${esc(o.toName || "")}<div class="muted" style="direction:ltr;text-align:right">${esc(phonePretty(o.to))}</div></td>
      <td><details><summary class="muted">הטקסט</summary><div style="white-space:pre-wrap;max-width:360px">${esc(o.text || "")}</div></details></td>
      <td>${waBtn(o)}</td></tr>`).join("")}
    </tbody></table>
    <div class="row" style="margin-top:10px"><span class="spacer"></span><button class="btn" id="sqclose">סגירה</button></div>`, true);
  bindSend(m, (a) => { a.textContent = "✓ נפתח בוואטסאפ"; a.classList.remove("btn-wa"); });
  m.querySelector("#sqclose").onclick = () => m.close();
}
function readyBanner() {
  const n = readyList().length;
  return n ? `<div class="card attention"><b>📤 ${n} הודעות מחכות לשליחה מהוואטסאפ שלך</b>
    <span class="spacer"></span><button class="btn btn-wa" data-openqueue>פתיחת הרשימה</button></div>` : "";
}
function bindBanner(host) {
  host.querySelectorAll("[data-openqueue]").forEach((b) => (b.onclick = openSendQueue));
}

// ===== חלונית פרטים בריחוף (ובנגיעה בטלפון) =====
function initTips() {
  if (initTips.done) return;
  initTips.done = true;
  const tip = document.createElement("div");
  tip.id = "tip";
  document.body.appendChild(tip);
  const show = (t) => {
    tip.textContent = t.dataset.tip;
    tip.style.display = "block";
    const r = t.getBoundingClientRect();
    tip.style.top = `${window.scrollY + r.bottom + 6}px`;
    const w = tip.offsetWidth || 280;
    tip.style.left = `${Math.max(8, Math.min(window.scrollX + r.left + r.width / 2 - w / 2, window.scrollX + window.innerWidth - w - 8))}px`;
  };
  const hide = () => { tip.style.display = "none"; };
  document.addEventListener("mouseover", (e) => {
    const t = e.target.closest?.("[data-tip]");
    if (t) show(t); else if (!e.target.closest?.("#tip")) hide();
  });
  document.addEventListener("click", (e) => {
    const t = e.target.closest?.("[data-tip]");
    if (t && !t.closest("button,a,input,select")) show(t);
    else if (!e.target.closest?.("#tip")) hide();
  });
}

// ===== תמונת מצב: כל עובד/ת, כל שלב =====
const STAGES = [
  ["invite", "קישור נשלח"], ["filled", "מילא/ה"], ["approved", "אושר ע״י"], ["hr", "כוח אדם אישרו"],
  ["summons", "זימון לעובד"], ["arrival", "אישר/ה הגעה"],
];
function upcomingDays(w) {
  const t = todayKey();
  return sortedDays(w.days).filter((k) => k >= t && isConfirmed(w.days[k]));
}
const sameArr = (a, b) => (a || []).length === (b || []).length && (a || []).every((x, i) => x === b[i]);
const msgTip = (o, head) => [head, o ? `${outboxStatusText(o)}${o.sentAt ? ` · ${fmtTime(o.sentAt)}` : o.createdAt ? ` · ${fmtTime(o.createdAt)}` : ""}` : "",
  o?.lastError || "", o?.text ? `\n${o.text}` : ""].filter(Boolean).join("\n");
function outCell(o, head, fallbackDone) {
  if (!o) return fallbackDone ? { st: "done", tip: head } : { st: "none", tip: "" };
  return { st: outOk(o) ? "done" : outBad(o) ? "bad" : "wait", tip: msgTip(o, head) };
}

function stagesOf(w, ob) {
  const f = w.flow || {};
  const days = upcomingDays(w);
  const changed = !!f.approvedAt && !sameArr(days, f.approvedDays);
  const req = f.hrReq ? hrReqs.find((r) => r.id === f.hrReq) : null;
  const s = {};
  s.invite = f.inviteOut ? outCell(ob[f.inviteOut], `קישור נוצר ${fmtTime(f.inviteAt)}${f.inviteCount > 1 ? ` (${f.inviteCount} פעמים)` : ""}`, true)
    : { st: "none", tip: phoneOf(w) ? "עוד לא נשלח קישור" : "אין טלפון. צריך להוסיף כדי לשלוח" };
  s.filled = w.submittedAt
    ? { st: "done", tip: `מילא/ה ${fmtTime(w.submittedAt)}${w.submitCount > 1 ? ` · עדכן/ה ${w.submitCount} פעמים` : ""}\nימים: ${fmtRanges(days) || "אין"}${w.note ? `\nהערה: ${w.note}` : ""}${w.nameBefore ? `\nהשם שונה ע״י העובד/ת (היה: ${w.nameBefore})` : ""}` }
    : { st: f.inviteOut ? "wait" : "none", tip: f.inviteOut ? "ממתינים שימלא/תמלא" : "" };
  s.approved = f.approvedAt
    ? (changed
      ? { st: "bad", tip: `⚠ הימים השתנו אחרי האישור\nאושר: ${fmtRanges(f.approvedDays)}\nעכשיו: ${fmtRanges(days) || "אין"}\nצריך לאשר שוב` }
      : { st: "done", tip: `אושר ${fmtTime(f.approvedAt)} ע״י ${f.approvedBy || ""}\nימים: ${fmtRanges(f.approvedDays)}` })
    : { st: w.submittedAt || days.length ? "wait" : "none", tip: w.submittedAt || days.length ? `מחכה לאישור שלך\nימים: ${fmtRanges(days) || "אין"}` : "" };
  const hrOut = f.hrReq ? ob[`hr_${f.hrReq}_0`] : null;
  s.hr = f.hrOkAt
    ? { st: "done", tip: f.hrOkVia === "board" ? `כוח אדם אישרו בדף אישור הזימונים ${fmtTime(f.hrOkAt)}` : msgTip(hrOut, `כוח אדם אישרו ${fmtTime(f.hrOkAt || req?.confirmedAt)}`) }
    : f.hrReq ? { st: outBad(hrOut) ? "bad" : "wait", tip: msgTip(hrOut, outOk(hrOut) ? "נשלח לכוח אדם, ממתין ללחיצה על אישור" : "ההודעה לכוח אדם מחכה לשליחה ממך") } : { st: "none", tip: "" };
  const cmdOk = f.cmdOkOut ? ob[f.cmdOkOut] : null;
  const cmdA = f.hrReq ? ob[`cmdA_${f.hrReq}_0`] : null;
  s.cmd = cmdOk ? outCell(cmdOk, "עדכון למפקד: כוח אדם אישרו")
    : cmdA ? { st: outBad(cmdA) ? "bad" : "wait", tip: msgTip(cmdA, "עדכון למפקד על השליחה לכוח אדם. כשכוח אדם יאשרו, יוכן לו עדכון נוסף") }
      : { st: "none", tip: f.hrReq ? "אין נמען מפקד בהגדרות" : "" };
  s.summons = f.summonsOut ? outCell(ob[f.summonsOut], "זימון סופי לעובד/ת", true)
    : { st: f.hrReq ? "wait" : "none", tip: f.hrReq ? (msgCfg.summonsAfter === "approve" ? "" : "יוכן לשליחה אחרי שכוח אדם יאשרו") : "" };
  s.arrival = f.arrivalAt
    ? { st: "done", tip: `אישר/ה הגעה ${fmtTime(f.arrivalAt)} (בקישור)` }
    : { st: f.summonsOut ? "wait" : "none", tip: f.summonsOut ? "ממתינים לאישור הגעה" : "" };
  return { s, days, changed, needsApproval: days.length > 0 && (!f.approvedAt || changed) };
}
const ST_ICON = { done: "✅", wait: "⏳", bad: "⚠️", none: "–" };
let stFilter = "";
const stSel = new Set();

function renderStatus(host) {
  initTips();
  const ob = outById();
  const rows = workers.map((w) => ({ w, ...stagesOf(w, ob) }));
  const count = (k) => rows.filter((r) => r.s[k].st === "done").length;
  const need = rows.filter((r) => r.needsApproval && pnOf(r.w));
  const waitHr = rows.filter((r) => r.s.hr.st === "wait").length;
  const bad = rows.filter((r) => STAGES.some(([k]) => r.s[k].st === "bad")).length;
  const filters = {
    "": ["הכל", () => true],
    me: [`מחכים לאישור שלי (${rows.filter((r) => r.needsApproval).length})`, (r) => r.needsApproval],
    worker: ["ממתינים לעובד", (r) => r.s.filled.st === "wait" && !fixedQuiet(r.w)],
    nolink: ["לא נשלח קישור", (r) => r.s.invite.st === "none"],
    hr: [`ממתינים לכוח אדם (${waitHr})`, (r) => r.s.hr.st === "wait"],
    bad: [`תקלות (${bad})`, (r) => STAGES.some(([k]) => r.s[k].st === "bad")],
  };
  const list = sortList(rows.filter(filters[stFilter]?.[1] || (() => true)), { ...sortPref.status, info: (r) => sortInfo(r.w, r.needsApproval) });
  for (const id of [...stSel]) if (!workers.some((w) => w.id === id)) stSel.delete(id);
  const recip = (role) => (msgCfg.recipients || []).filter((r) => r[role] && r.phone).map((r) => r.name || phonePretty(r.phone));
  host.innerHTML = `
    ${can.admin ? readyBanner() + fixedBanner() + boardsCard() : ""}
    <div class="kpis">
      ${STAGES.map(([k, l]) => `<div class="kpi ${count(k) === workers.length && workers.length ? "good" : ""}"><b>${count(k)}<small>/${workers.length}</small></b><span>${l}</span></div>`).join("")}
    </div>
    ${can.admin && need.length ? `<div class="card attention"><b>${need.length} מחכים לאישור שלך</b>
      <span class="muted">${need.slice(0, 8).map((r) => esc(r.w.name)).join(", ")}${need.length > 8 ? "…" : ""}</span>
      <span class="spacer"></span><button class="btn btn-primary" id="stApproveAll">✅ אישור ושליחה לכולם</button></div>` : ""}
    <div class="filters">
      <select id="stf">${Object.entries(filters).map(([k, [l]]) => `<option value="${k}" ${stFilter === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
      ${sortControls("ssort", sortPref.status, { admin: can.admin })}
      <span class="spacer"></span>
      ${can.admin ? `<button class="btn" id="stRoster">📋 מזומנים לשבוע הקרוב</button><button class="btn" id="stBoard">🪖 דף אישור זימונים לכוח אדם</button>` : ""}
      ${can.admin ? `<button class="btn" id="stInv" ${stSel.size ? "" : "disabled"}>📨 שליחת קישור (${stSel.size})</button>
      <button class="btn btn-primary" id="stApp" ${stSel.size ? "" : "disabled"}>✅ אישור ושליחה (${stSel.size})</button>` : ""}
    </div>
    <div class="card" style="overflow:auto;padding:0">
      <table class="staff status"><thead><tr>
        ${can.admin ? `<th><input type="checkbox" id="stAll" ${list.length && list.every((r) => stSel.has(r.w.id)) ? "checked" : ""}></th>` : ""}
        <th style="text-align:right">שם</th><th>ימים</th>${STAGES.map(([, l]) => `<th>${l}</th>`).join("")}${can.admin ? "<th></th>" : ""}</tr></thead><tbody>
      ${list.map(({ w, s, days, needsApproval }) => `<tr class="${needsApproval ? "need" : ""}">
        ${can.admin ? `<td><input type="checkbox" data-stsel="${w.id}" ${stSel.has(w.id) ? "checked" : ""}></td>` : ""}
        <td><a href="#" data-worker="${w.id}" class="wname">${esc(w.name)}</a> ${tag(w.role, true)}
          ${can.admin && !phoneOf(w) ? `<div class="flag-req">אין טלפון</div>` : ""}${can.admin && !pnOf(w) && w.submittedAt ? `<div class="flag-req">אין מ.א.</div>` : ""}</td>
        <td class="days-cell" data-tip="${esc(days.length ? days.map((k) => `יום ${dayFull(k)} ${dm(k)}${w.days[k].src === "admin" ? " ✎ ידני" : w.days[k].src === "worker" ? " 👤 מהעובד" : ""}`).join("\n") : "אין ימים מסומנים")}">${days.length ? `${days.length} <span class="muted">${esc(fmtRanges(days).slice(0, 26))}</span>` : `<span class="muted">0</span>`}</td>
        ${STAGES.map(([k]) => `<td class="stc st-${s[k].st}" ${s[k].tip ? `data-tip="${esc(s[k].tip)}"` : ""}>${ST_ICON[s[k].st]}</td>`).join("")}
        ${can.admin ? `<td><div class="row" style="flex-wrap:nowrap">
          <button class="btn btn-small" data-inv="${w.id}" ${phoneOf(w) ? "" : "disabled"} title="קישור למילוי">📨</button>
          <button class="btn btn-small ${needsApproval ? "btn-primary" : ""}" data-app="${w.id}" ${days.length ? "" : "disabled"} title="אישור ושליחה לכוח אדם">✅</button></div></td>` : ""}
      </tr>`).join("") || `<tr><td colspan="12" class="muted">אין עובדים${stFilter ? " שמתאימים לסינון" : ""}.</td></tr>`}
      </tbody></table></div>
    <div class="legend"><span>✅ בוצע</span><span>⏳ ממתין</span><span>⚠️ צריך טיפול</span><span>– עוד לא</span><span>ריחוף או נגיעה על סימן מציגים את הפרטים</span></div>
    ${can.admin ? `<div class="muted">אישור ושליחה: ${recip("hr").length ? `כוח אדם (${esc(recip("hr").join(", "))})` : `<span class="flag-req">אין נמען כוח אדם</span>`}.
      הזימון לעובד מוכן ${msgCfg.summonsAfter === "approve" ? "מיד באישור שלך" : "אחרי שכוח אדם מאשרים"}. אישורים מהקישורים נקלטים כשדף הניהול פתוח.</div>` : ""}`;
  host.querySelector("#stf").onchange = (e) => { stFilter = e.target.value; render(); };
  bindSort(host, "ssort", "status");
  host.querySelectorAll("[data-worker]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openWorker(a.dataset.worker); }));
  if (!can.admin) return;
  bindBanner(host);
  bindFixedBanner(host);
  host.querySelectorAll("[data-stsel]").forEach((c) => (c.onchange = () => { if (c.checked) stSel.add(c.dataset.stsel); else stSel.delete(c.dataset.stsel); render(); }));
  host.querySelector("#stAll").onchange = (e) => { for (const r of list) { if (e.target.checked) stSel.add(r.w.id); else stSel.delete(r.w.id); } render(); };
  host.querySelector("#stRoster").onclick = () => openRoster();
  host.querySelector("#stBoard").onclick = () => openBoardModal();
  bindBoards(host);
  host.querySelector("#stInv").onclick = () => sendInvites([...stSel]);
  host.querySelector("#stApp").onclick = () => approveWorkers([...stSel]);
  host.querySelector("#stApproveAll")?.addEventListener("click", () => approveWorkers(need.map((r) => r.w.id)));
  host.querySelectorAll("[data-inv]").forEach((b) => (b.onclick = () => sendInvites([b.dataset.inv])));
  host.querySelectorAll("[data-app]").forEach((b) => (b.onclick = () => approveWorkers([b.dataset.app])));
}

async function sendInvites(ids, { quick = false } = {}) {
  const list = ids.map((id) => allWorkers.find((w) => w.id === id)).filter(Boolean);
  const noPhone = list.filter((w) => !phoneOf(w));
  const ok = list.filter((w) => phoneOf(w));
  if (!ok.length) return toast("אין טלפון לעובדים שנבחרו");
  // בתצוגה המהירה ההודעה רק מוכנה, והשליחה בכפתור הירוק שבכרטיס
  if (!quick && !confirm(`להכין קישור אישי למילוי ל־${ok.length}: ${ok.map((w) => w.name).join(", ")}?\n\nההודעות ייפתחו אחת אחת בוואטסאפ שלך לשליחה.${noPhone.length ? `\n\nבלי טלפון (לא יוכן): ${noPhone.map((w) => w.name).join(", ")}` : ""}`)) return;
  try {
    const r = await flow.invite(ok.map((w) => w.id), flow.withDefaults(msgCfg), me.email);
    const failed = r.results.filter((x) => !x.ok);
    stSel.clear();
    toast(`הוכנו ${r.results.length - failed.length} הודעות${failed.length ? `. לא הוכן: ${failed.map((x) => `${x.name || ""} (${x.error})`).join(", ")}` : ""}`, 6000);
    render();
    if (quick) toast(failed.length ? `לא הוכן: ${failed.map((x) => x.error).join(", ")}` : "ההודעה מוכנה. לוחצים על הכפתור הירוק כדי לשלוח", 5000);
    else setTimeout(openSendQueue, 400);
  } catch (e) {
    console.error(e);
    toast(`לא הצליח: ${e.message}`, 6000);
  }
}

async function approveWorkers(ids, { quick = false, force = false } = {}) {
  const hr = (msgCfg.recipients || []).filter((r) => r.hr && r.phone);
  if (!hr.length) { tab = "msgs"; render(); return toast("צריך להגדיר קודם נמען של כוח אדם", 5000); }
  const list = ids.map((id) => allWorkers.find((w) => w.id === id)).filter(Boolean).map((w) => ({ w, days: upcomingDays(w) })).filter((x) => x.days.length);
  if (!list.length) return toast("אין ימים מסומנים לאשר");
  const noPn = list.filter((x) => !pnOf(x.w));
  const lines = list.map((x) => `• ${x.w.name} (${x.days.length} ימים): ${x.days.map((k) => dm(k)).join(", ")}${pnOf(x.w) ? "" : " (חסר מ.א., לא יישלח)"}`).join("\n");
  if (!confirm(`לאשר ולהכין הודעות?\n\n${lines}\n\nאל: כוח אדם (${hr.map((r) => r.name || phonePretty(r.phone)).join(", ")})`)) return;
  try {
    const r = await flow.approve(list.filter((x) => !noPn.includes(x)).map((x) => x.w.id), flow.withDefaults(msgCfg), me.email, { force, mainKey: mainBoard()?.key || "" });
    stSel.clear();
    toast(`${r.approved.length ? `אושרו: ${r.approved.join(", ")}` : "לא אושר דבר"}${r.skipped.length ? `. דולגו: ${r.skipped.map((x) => `${x.name || ""} (${x.error})`).join(", ")}` : ""}`, 7000);
    render();
    if (r.approved.length && !quick) setTimeout(openSendQueue, 400);
  } catch (e) {
    console.error(e);
    toast(`לא הצליח: ${e.message}`, 6000);
  }
}

// ===== קבע וסדירים: לא בשיבוץ המילואים =====
// מי שמסומן/ת קבע/סדיר לא נמצא/ת ב-workers בכלל, לכן אין מה לחכות לו/לה
const fixedQuiet = (w) => isFixed(w);
// השמות שביקשת להוציא מהשיבוץ (15.12). מוצעים לסימון בלחיצה, לא מסומנים לבד
const FIXED_SUGGEST = ["שלומי רוזן", "טליה מלול", "אלמוג ירקוני", "דניאל שלום", "אברהם אדנה", "נדב שוורץ"].map(normName);
const FIXED_DISMISS = "miluim.regularSuggest.dismissed";
function fixedCandidates() {
  return allWorkers.filter((w) => !isFixed(w) && w.fixed !== false && FIXED_SUGGEST.includes(normName(w.name)));
}
function fixedBanner() {
  const c = fixedCandidates();
  if (!c.length || localStorage.getItem(FIXED_DISMISS) === "1") return "";
  return `<div class="card attention" id="fixedBanner"><b>להוציא את אנשי הקבע והסדירים משיבוץ המילואים?</b>
    <span class="muted">${c.map((w) => esc(w.name)).join(", ")}</span>
    <span class="spacer"></span><button class="btn btn-primary" id="fixedGo">בחירה והוצאה</button><button class="btn" id="fixedNo">לא עכשיו</button></div>`;
}
function bindFixedBanner(host) {
  host.querySelector("#fixedNo")?.addEventListener("click", () => { localStorage.setItem(FIXED_DISMISS, "1"); render(); });
  host.querySelector("#fixedGo")?.addEventListener("click", () => {
    const c = fixedCandidates();
    const m = modal(`<h3>קבע וסדירים: מחוץ לשיבוץ המילואים</h3>
      <div class="muted">מי שמסומן/ת לא יופיע/תופיע בסיכומים, בלוח, בטבלת הימים ובחודש קדימה, ולא יקבל/תקבל קישורים לשיבוץ. הוא/היא נשאר/ת בלשונית כוח אדם וכל הנתונים נשמרים, לשיבוץ השעות בהמשך. אפשר לבטל בכרטיס של כל אחד.</div>
      <div style="margin:10px 0;display:grid;gap:6px">${c.map((w) => `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-fx="${w.id}" checked style="width:auto"> ${esc(w.name)}${w.role ? ` <span class="muted">(${esc(w.role)})</span>` : ""}</label>`).join("")}</div>
      <div class="row"><button class="btn btn-primary" id="fxSave">הוצאה מהשיבוץ</button><span class="spacer"></span><button class="btn" id="fxClose">ביטול</button></div>`);
    m.querySelector("#fxClose").onclick = () => m.close();
    m.querySelector("#fxSave").onclick = async () => {
      const ids = [...m.querySelectorAll("[data-fx]")].filter((x) => x.checked).map((x) => x.dataset.fx);
      try {
        for (const id of ids) await patch(id, { fixed: true });
        m.close();
        toast(`${ids.length} הוצאו משיבוץ המילואים. הם נשארים בכוח אדם`);
      } catch (e) { /* patch כבר הציג הודעה */ }
    };
  });
}
// השיבוץ נעול לחייל (אושר או ננעל): קישור רגיל יראה לו "פנו למפקד", לכן שולחים קישור לעריכה
const editLockedW = (w) => !!w.adminLocked || (!w.editOpen && (!!w.flow?.approvedAt || !!w.submittedAt));
// קישור לעריכה: פותח לעובד/ת את הימים ששלח/ה ומכין הודעה בוואטסאפ
async function sendEditLink(id) {
  const w = allWorkers.find((x) => x.id === id);
  if (!w) return;
  try {
    const r = await flow.reopenForEdit(id, flow.withDefaults(msgCfg), me.email);
    if (!r.ok) return toast(`לא נוצר: ${r.error}`);
    toast(r.phone ? "הימים נפתחו לעריכה וההודעה מוכנה. לוחצים על הכפתור הירוק כדי לשלוח" : "הימים נפתחו לעריכה. אין טלפון, צריך להוסיף מספר כדי לשלוח", 6000);
    render();
  } catch (e) {
    console.error(e);
    toast(`לא הצליח: ${e.message}`, 6000);
  }
}

// ===== הודעה למפקד: כל מי שמזומן בשבוע הקרוב, שורה לכל אדם ויום =====
let rosterPref = { worker: true, by: "date", to: "" };
function rosterPeople(from, to, onlyWorker) {
  return workers.map((w) => ({
    name: w.name,
    days: sortedDays(w.days).filter((k) => k >= from && k <= to && isConfirmed(w.days[k]) && (!onlyWorker || w.days[k]?.src === "worker")),
  })).filter((p) => p.days.length);
}
function openRoster() {
  const cfg = flow.withDefaults(msgCfg);
  const recips = (msgCfg.recipients || []).filter((r) => r.phone);
  const pick = rosterPref.to && recips.some((r) => r.phone === rosterPref.to) ? rosterPref.to
    : (recips.find((r) => /אברהם/.test(r.name || "")) || recips.find((r) => r.cmd) || recips.find((r) => r.hr) || {}).phone || "";
  const t0 = todayKey();
  const m = modal(`<h3>הודעה למפקד: מי מזומן בשבוע הקרוב</h3>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <div><label for="rfrom">מיום</label><input id="rfrom" type="date" value="${t0}"></div>
      <div><label for="rto">עד יום</label><input id="rto" type="date" value="${addDays(t0, 6)}"></div>
      <div><label for="rby">סדר</label><select id="rby"><option value="date" ${rosterPref.by === "date" ? "selected" : ""}>לפי תאריך</option><option value="name" ${rosterPref.by === "name" ? "selected" : ""}>לפי שם</option></select></div>
      <div style="flex:1;min-width:150px"><label for="rrec">אל</label><select id="rrec">
        ${recips.map((r) => `<option value="${esc(r.phone)}" ${r.phone === pick ? "selected" : ""}>${esc(r.name || phonePretty(r.phone))}</option>`).join("")}
        <option value="" ${pick ? "" : "selected"}>בלי נמען (בוחרים בוואטסאפ)</option></select></div>
    </div>
    <label class="row" style="gap:6px;margin:8px 0"><input type="checkbox" id="rworker" ${rosterPref.worker ? "checked" : ""}> רק ימים שהחיילים הזינו בעצמם</label>
    <div class="muted" id="rsum"></div>
    <textarea id="rtext" style="width:100%;min-height:280px;margin-top:6px"></textarea>
    <div class="muted">אפשר לערוך את הטקסט לפני השליחה.</div>
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <a class="btn btn-wa" id="rwa" target="_blank" rel="noopener" href="#">פתיחה בוואטסאפ</a>
      <button class="btn" id="rcopy">העתקה</button>
      <span class="spacer"></span><button class="btn" id="rclose">סגירה</button>
    </div>`, true);
  const $ = (id) => m.querySelector(id);
  const build = () => {
    let from = $("#rfrom").value || t0;
    let to = $("#rto").value || addDays(from, 6);
    if (to < from) [from, to] = [to, from];
    rosterPref = { worker: $("#rworker").checked, by: $("#rby").value, to: $("#rrec").value };
    const r = recips.find((x) => x.phone === rosterPref.to);
    const res = rosterMessage(rosterPeople(from, to, rosterPref.worker), { from, to, by: rosterPref.by, onlyWorker: rosterPref.worker, toName: r ? firstOf(r.name || "") : "", signature: cfg.signature });
    $("#rtext").value = res.text;
    $("#rsum").textContent = `${res.people} אנשים · ${res.rows.length} ימים · ${dayShort(from)} ${dm(from)} עד ${dayShort(to)} ${dm(to)}`;
    sync();
  };
  const sync = () => { $("#rwa").href = waLink(rosterPref.to, $("#rtext").value); };
  ["#rfrom", "#rto", "#rby", "#rrec", "#rworker"].forEach((id) => ($(id).onchange = build));
  $("#rtext").oninput = sync;
  $("#rcopy").onclick = () => copyText($("#rtext").value);
  $("#rclose").onclick = () => m.close();
  build();
}

// ===== הודעה לכוח אדם בכל יום שלישי: מי מזומן בשבוע הבא, ראשון עד שבת =====
const hrWeekSentOf = (from) => (msgCfg.hrWeekSent || {})[from] || null;
// מיום שלישי עד שבת מוצג סימן בראש התצוגה המהירה, עד שההודעה לשבוע הבא נפתחה לשליחה
function hrWeekBanner() {
  const d = dow(todayKey());
  if (d < 2) return "";
  const w = nextWeek();
  const sent = hrWeekSentOf(w.from);
  if (sent) return `<div class="card qhrweek sent"><b>✓ ההודעה לכוח אדם לשבוע הבא (${dm(w.from)}–${dm(w.to)}) נפתחה לשליחה ${esc(fmtTime(sent.at))}</b>
    <span class="spacer"></span><button class="btn btn-small" data-hrweek>פתיחה שוב</button></div>`;
  return `<div class="card attention qhrweek"><b>📅 ${d === 2 ? "היום יום שלישי: " : ""}זה הזמן לשלוח לכוח אדם את הזימונים לשבוע הבא (${dm(w.from)}–${dm(w.to)})</b>
    <span class="spacer"></span><button class="btn btn-wa" data-hrweek>הכנת ההודעה</button></div>`;
}
function hrWeekPeople(from, to) {
  const ex = new Set(mainBoard()?.excluded || []);
  return workers.filter((w) => !ex.has(w.id)).map((w) => ({
    name: w.name, pn: pnOf(w) || "",
    days: sortedDays(w.days).filter((k) => k >= from && k <= to && isConfirmed(w.days[k])),
  })).filter((p) => p.days.length);
}
function openHrWeekMsg() {
  const cfg = flow.withDefaults(msgCfg);
  const recips = (msgCfg.recipients || []).filter((r) => r.phone);
  const hr = recips.find((r) => r.hr);
  const w0 = nextWeek();
  const m = modal(`<h3>הודעה לכוח אדם: מי מזומן בשבוע הבא</h3>
    <div class="muted">ראשון עד שבת של השבוע הבא, לפי ימים: שם ומספר אישי לכל מי שמגיע. נשלח בכל יום שלישי. ההודעה יוצאת רק כשלוחצים שליחה בוואטסאפ.</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px">
      <div><label for="hwmfrom">מיום</label><input id="hwmfrom" type="date" value="${w0.from}"></div>
      <div><label for="hwmto">עד יום</label><input id="hwmto" type="date" value="${w0.to}"></div>
      <div style="flex:1;min-width:150px"><label for="hwmrec">אל</label><select id="hwmrec">
        ${recips.map((r) => `<option value="${esc(r.phone)}" ${hr && r.phone === hr.phone ? "selected" : ""}>${esc(r.name || phonePretty(r.phone))}</option>`).join("")}
        <option value="" ${hr ? "" : "selected"}>בלי נמען (בוחרים בוואטסאפ)</option></select></div>
    </div>
    <div class="muted" id="hwmsum"></div>
    <textarea id="hwmtext" style="width:100%;min-height:300px;margin-top:6px"></textarea>
    <div class="muted">אפשר לערוך את הטקסט לפני השליחה. מי שהורדת מדף האישורים של כוח אדם לא מופיע.</div>
    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <a class="btn btn-wa" id="hwmwa" target="_blank" rel="noopener" href="#">פתיחה בוואטסאפ</a>
      <button class="btn" id="hwmcopy">העתקה</button>
      <span class="spacer"></span><button class="btn" id="hwmclose">סגירה</button>
    </div>`, true);
  const $ = (id) => m.querySelector(id);
  let from = w0.from;
  const build = () => {
    from = $("#hwmfrom").value || w0.from;
    let to = $("#hwmto").value || addDays(from, 6);
    if (to < from) [from, to] = [to, from];
    const r = recips.find((x) => x.phone === $("#hwmrec").value);
    const ppl = hrWeekPeople(from, to);
    const noPn = ppl.filter((x) => !x.pn).map((x) => x.name);
    const res = hrWeekMessage(ppl, { from, to, toName: r ? (r.name || "") : "", signature: cfg.signature, tpl: template(cfg, "hrWeek") });
    $("#hwmtext").value = res.text;
    const sent = hrWeekSentOf(from);
    $("#hwmsum").innerHTML = `${res.people} חיילים · ${res.days} ימים${sent ? ` · נפתחה לשליחה ${esc(fmtTime(sent.at))}` : ""}${noPn.length ? `<div class="flag-req">חסר מספר אישי: ${esc(noPn.join(", "))}</div>` : ""}`;
    sync();
  };
  const sync = () => { $("#hwmwa").href = waLink($("#hwmrec").value, $("#hwmtext").value); };
  ["#hwmfrom", "#hwmto", "#hwmrec"].forEach((id) => ($(id).onchange = build));
  $("#hwmtext").oninput = sync;
  $("#hwmcopy").onclick = () => copyText($("#hwmtext").value);
  $("#hwmclose").onclick = () => m.close();
  // הלחיצה פותחת את הוואטסאפ; נרשם שההודעה לשבוע הזה נפתחה לשליחה
  $("#hwmwa").addEventListener("click", () => {
    setDoc(doc(db, "config", "messaging"), { hrWeekSent: { [from]: { at: serverTimestamp(), by: me.email } } }, { merge: true })
      .catch((e) => console.warn("hrWeekSent", e));
  });
  build();
}

// ===== דף אישור זימונים לכוח אדם (/h/): טווח ימים, כל חייל מאושר בנפרד =====
const activeBoards = () => Object.entries(hrBoards).map(([key, b]) => ({ key, ...b }))
  .filter((b) => b.to >= todayKey()).sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
const BOARD_LINE = {
  ok: ["ok", "✅ כוח אדם אישרו את הזימון"],
  wait: ["wait", "⏳ בדף אישור הזימונים, עוד לא אושר"],
  changed: ["changed", "🔄 הימים השתנו, מחכה לאישור מחדש של כוח אדם"],
  cancel: ["changed", "✖ כל הימים ירדו, מחכה שכוח אדם יראו שהזימון בוטל"],
};
function boardLine(w, stateText = "") {
  const bs = workerBoardState(Object.values(hrBoards), w.id, todayKey());
  if (!bs || (bs.st === "ok" && stateText.includes("כוח אדם אישרו"))) return "";
  const [c, l] = BOARD_LINE[bs.st];
  return `<div class="qsum ${c}">${esc(l)}</div>`;
}
function boardsCard() {
  const list = activeBoards();
  if (!list.length) return "";
  return `<div class="card hrbs"><b>🪖 דפי אישור זימונים לכוח אדם</b>
    ${list.map((b) => {
      const p = boardProgress(b);
      const ch = p.changed;
      return `<div class="hrb-line">
        <span>${b.main ? `כל התקופה (עד ${dm(b.to)})` : `${dm(b.from)}–${dm(b.to)}`}</span>
        <span class="pill ${p.done === p.total ? "ok" : "warn"}">${p.done}/${p.total} אושרו</span>
        <span class="pill ${p.daysOk === p.days ? "ok" : "warn"}">${p.daysOk}/${p.days} ימים</span>
        ${ch ? `<span class="pill bad">🔄 ${ch} שינויים מחכים</span>` : ""}
        <span class="spacer"></span>
        <button class="btn btn-small" data-bcopy="${esc(b.key)}">העתקת הקישור</button>
        <button class="btn btn-small" data-bsend="${esc(b.key)}">📤 הודעה לכוח אדם</button>
      </div>`;
    }).join("")}
    <div class="muted">כוח אדם רואים בדף כל שינוי שעשית בימים (יום שירד מסומן מחוק). הסימונים שלהם נקלטים כאן כשדף הניהול פתוח.</div></div>`;
}
function bindBoards(host) {
  host.querySelectorAll("[data-bcopy]").forEach((b) => (b.onclick = () => copyText(flow.boardLink(b.dataset.bcopy))));
  host.querySelectorAll("[data-bsend]").forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try {
      const n = await flow.requeueBoard(b.dataset.bsend, flow.withDefaults(msgCfg), me.email);
      toast(n ? "ההודעה מוכנה. לוחצים על הכפתור הירוק כדי לשלוח" : "ההודעה כבר מחכה לשליחה");
      setTimeout(openSendQueue, 400);
    } catch (e) {
      console.error(e);
      toast(`לא הצליח: ${e.message}`, 6000);
    } finally { b.disabled = false; }
  }));
}
// הדף של כל התקופה לכוח אדם (יש רק אחד, ואליו מפנה כל הודעה לכוח אדם)
const mainBoard = () => activeBoards().find((b) => b.main) || null;
// חלון דף האישורים: תמיד הדף של כל התקופה. התאריכים בחלון רק מסננים את הרשימה שמוצגת כאן
function openBoardModal(range = null) {
  const cfg = flow.withDefaults(msgCfg);
  const hrNames = recipientsNames("hr");
  const t0 = todayKey();
  const end = () => [mainBoard()?.to || "", flow.periodEndOf(allWorkers, t0)].sort().pop();
  const week = defaultRange(t0);
  const view0 = range || { from: t0, to: end() };
  // מי שהורד מהדף נשאר מחוץ לו (גם מדפים קודמים)
  const exDefault = new Set(mainBoard()?.excluded || activeBoards().flatMap((b) => b.excluded || []));
  const m = modal(`<h3>דף אישור זימונים לכוח אדם · כל התקופה</h3>
    <div class="muted">כוח אדם מקבלים קישור אחד בוואטסאפ לדף של כל התקופה, בלי כניסה ובלי סיסמה. לכל חייל מופיעים שם, מספר אישי וכל הימים שהוא מגיע. כוח אדם לוחצים על כל תאריך כדי לאשר אותו (נצבע בירוק), או מאשרים בבת אחת את כל הימים עד תאריך שהם בוחרים. כל שינוי שתעשה/י בימים יופיע להן באותו קישור.</div>
    <div id="bexist"></div>
    <div class="muted" style="margin-top:8px">הצגה בחלון בלבד (הקישור לכוח אדם תמיד לכל התקופה):</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;align-items:flex-end">
      <div><label for="bfrom">מיום</label><input id="bfrom" type="date" value="${view0.from}"></div>
      <div><label for="bto">עד יום</label><input id="bto" type="date" value="${view0.to}"></div>
      <button class="btn btn-small" id="bweek">עד שבת</button>
      <button class="btn btn-small" id="ball">כל התקופה</button>
    </div>
    <div><b id="brange"></b></div>
    <div class="muted" id="bsum" style="margin-top:8px"></div>
    <div id="blist" class="blist"></div>
    <div class="muted" style="margin-top:4px">מורידים סימון ממי שלא צריך להופיע בדף של כוח אדם. ✏️ ימים: עריכה של הימים שהחייל הזין, והשינוי יופיע בדף של כוח אדם.</div>
    <div class="muted" style="margin-top:6px">אל: ${hrNames.length ? esc(hrNames.join(", ")) : `<span class="flag-req">לא הוגדר נמען של כוח אדם (לשונית הודעות)</span>`}</div>
    <div class="row" style="gap:8px;margin-top:10px">
      <button class="btn btn-primary" id="bgo">יצירת הדף והכנת הודעה</button>
      <span class="spacer"></span><button class="btn" id="bclose">סגירה</button>
    </div>`, true);
  const $ = (id) => m.querySelector(id);
  let items = [];
  let from = view0.from;
  let to = view0.to;
  let excluded = new Set(exDefault);
  let editing = "";
  const set = (r) => { $("#bfrom").value = r.from; $("#bto").value = r.to; build(); };
  const build = () => {
    const main = mainBoard();
    from = $("#bfrom").value || t0;
    to = $("#bto").value || end();
    if (to < from) [from, to] = [to, from];
    $("#brange").textContent = `${dayShort(from)} ${dm(from)} עד ${dayShort(to)} ${dm(to)}`;
    if (main) {
      const p = boardProgress(main);
      $("#bexist").innerHTML = `<div class="card attention" style="margin-top:8px">הדף של כל התקופה כבר קיים (עד ${dm(main.to)}): ${p.done}/${p.total} חיילים אושרו, ${p.daysOk}/${p.days} ימים. הוא מתעדכן לבד, ואפשר לשלוח שוב את אותו קישור.</div>`;
    } else {
      $("#bexist").innerHTML = `<div class="card" style="margin-top:8px">עוד אין דף. הכפתור ייצור דף אחד לכל התקופה (עד ${dm(end())}) ויכין הודעה עם הקישור.</div>`;
    }
    $("#bgo").textContent = main ? "הכנת הודעה עם הקישור לדף" : "יצירת הדף והכנת הודעה";
    // כל החיילים של כל התקופה, ובחלון מוצגים רק הימים שבטווח שנבחר
    const whole = flow.boardPreview(t0, end(), allWorkers, priv);
    const all = whole.filter((it) => !excluded.has(it.id)).length;
    items = whole.map((it) => ({ ...it, days: it.days.filter((k) => k >= from && k <= to) })).filter((it) => it.days.length);
    $("#bsum").textContent = whole.length ? `${all} חיילים בדף של כל התקופה${all < whole.length ? ` (${whole.length - all} הורדו מהדף)` : ""} · בטווח שבחלון: ${items.length}`
      : "אין חיילים שמגיעים בתקופה הזו.";
    $("#blist").innerHTML = items.map((it) => `<div class="bitem ${excluded.has(it.id) ? "bout" : ""}" data-bi="${it.id}">
      <label class="bchk"><input type="checkbox" data-binc="${it.id}" ${excluded.has(it.id) ? "" : "checked"}><b>${esc(it.name)}</b></label>
      <span class="muted">${it.pn ? `מ.א. ${esc(it.pn)}` : `<span class="flag-req">חסר מ.א.</span>`}</span>
      <span>${it.days.length} ימים: ${esc(fmtRanges(it.days))}</span>
      <button class="btn btn-small" data-bed="${it.id}">✏️ ימים</button>
      ${editing === it.id ? dayEditor(it.id) : ""}</div>`).join("");
    $("#bgo").disabled = (!all && !main) || !hrNames.length;
    bindList();
  };
  // עורך ימים: כל יום בטווח שבחלון (מהיום והלאה), מסומן אם החייל מגיע
  const dayEditor = (id) => {
    const w = allWorkers.find((x) => x.id === id);
    const lo = from > t0 ? from : t0;
    const keys = [];
    for (let k = lo; k <= to && keys.length < 120; k = addDays(k, 1)) keys.push(k);
    return `<div class="bedit" data-bedit="${id}">
      <div class="muted">מסמנים את הימים שהחייל מגיע. יום שירד נשמר כ"לא מגיע/ה" עם מה שהיה בו, ולא נמחק.</div>
      <div class="bdays">${keys.map((k) => `<label class="bday ${isWeekend(k) ? "we" : ""}"><input type="checkbox" data-bk="${k}" ${isConfirmed(w?.days?.[k]) ? "checked" : ""}>${dayShort(k)} ${dm(k)}</label>`).join("")}</div>
      <div class="row" style="gap:6px;margin-top:6px"><button class="btn btn-small btn-primary" data-bsave="${id}">שמירת הימים</button><button class="btn btn-small" data-bcancel>ביטול</button></div>
    </div>`;
  };
  const bindList = () => {
    m.querySelectorAll("[data-binc]").forEach((c) => (c.onchange = async () => {
      const id = c.dataset.binc;
      if (c.checked) excluded.delete(id); else excluded.add(id);
      const main = mainBoard();
      if (main) {
        try {
          await flow.setBoardExcluded(main.key, [...excluded], allWorkers, priv);
          toast(c.checked ? "החייל חזר לדף של כוח אדם" : "החייל הורד מהדף של כוח אדם");
        } catch (e) {
          console.error(e);
          toast(`לא הצליח: ${e.message}`, 6000);
        }
      }
      build();
    }));
    m.querySelectorAll("[data-bed]").forEach((b) => (b.onclick = () => { editing = editing === b.dataset.bed ? "" : b.dataset.bed; build(); }));
    m.querySelectorAll("[data-bcancel]").forEach((b) => (b.onclick = () => { editing = ""; build(); }));
    m.querySelectorAll("[data-bsave]").forEach((b) => (b.onclick = async () => {
      const id = b.dataset.bsave;
      const box = m.querySelector(`[data-bedit="${id}"]`);
      const want = [...box.querySelectorAll("[data-bk]")].filter((c) => c.checked).map((c) => c.dataset.bk);
      b.disabled = true;
      try {
        const r = await flow.adminSetDays(id, from, to, want, me.email);
        toast(r.added.length || r.removed.length
          ? `נשמר${r.removed.length ? `: ${r.removed.length} ימים ירדו` : ""}${r.added.length ? `${r.removed.length ? "," : ":"} ${r.added.length} ימים נוספו` : ""}. השינוי יופיע בדף של כוח אדם`
          : "לא היה שינוי", 5000);
        editing = "";
        build();
      } catch (e) {
        console.error(e);
        toast(`לא הצליח: ${e.message}`, 6000);
        b.disabled = false;
      }
    }));
  };
  $("#bfrom").onchange = build;
  $("#bto").onchange = build;
  $("#ball").onclick = () => set({ from: t0, to: end() });
  $("#bweek").onclick = () => set(week);
  $("#bclose").onclick = () => m.close();
  $("#bgo").onclick = async () => {
    $("#bgo").disabled = true;
    try {
      const main = mainBoard();
      if (main) {
        const n = await flow.requeueBoard(main.key, cfg, me.email);
        toast(n ? "ההודעה מוכנה. לוחצים על הכפתור הירוק כדי לשלוח" : "ההודעה כבר מחכה לשליחה");
      } else {
        const res = await flow.createBoard(t0, end(), allWorkers, priv, cfg, me.email, new Date(), [...excluded], { main: true });
        toast(`הדף נוצר (${res.count} חיילים). לוחצים על הכפתור הירוק כדי לשלוח לכוח אדם`, 5000);
      }
      m.close();
      setTimeout(openSendQueue, 400);
    } catch (e) {
      console.error(e);
      toast(`לא הצליח: ${e.message}`, 6000);
      $("#bgo").disabled = false;
    }
  };
  build();
}

// ===== אילו ימים כוח אדם אישרו =====
// השבוע הנוכחי והשבוע הבא (ראשון עד שבת)
const thisWeek = () => { const s = weekStart(todayKey()); return { from: todayKey(), to: addDays(s, 6) }; };
const nextWeek = () => { const s = addDays(weekStart(todayKey()), 7); return { from: s, to: addDays(s, 6) }; };
// הימים שהחייל מגיע בטווח, מחולקים: כוח אדם אישרו / עוד לא אישרו
function hrSplitIn(w, { from, to }) {
  const t = todayKey();
  const ks = sortedDays(w.days).filter((k) => k >= from && k <= to && k >= t && isConfirmed(w.days[k]));
  return { ok: ks.filter((k) => w.days[k]?.hrOk), wait: ks.filter((k) => !w.days[k]?.hrOk) };
}
const hrPendingIn = (w, r) => hrSplitIn(w, r).wait;
const dayChip = (w, k) => w.days?.[k]?.hrOk ? `<span class="hrok" title="כוח אדם אישרו">✓ ${dayShort(k)} ${dm(k)}</span>` : `<span class="hrwait" title="עוד לא אושר בכוח אדם">${dayShort(k)} ${dm(k)}</span>`;
// בכרטיס החייל: שורה לימים שכוח אדם אישרו, ושורה לימים שעוד לא
function qdaysSplit(w, days) {
  const ok = days.filter((k) => w.days?.[k]?.hrOk);
  const wait = days.filter((k) => !w.days?.[k]?.hrOk);
  return `<div class="qdays qsplit">
    ${ok.length ? `<div class="qdl qok"><b>✓ כוח אדם אישרו (${ok.length}):</b>${ok.map((k) => dayChip(w, k)).join("")}</div>` : ""}
    ${wait.length ? `<div class="qdl qwait"><b>⏳ עוד לא אושרו בכוח אדם (${wait.length}):</b>${wait.map((k) => dayChip(w, k)).join("")}</div>` : ""}
  </div>`;
}
// ימים שכבר עברו והחייל היה מסומן שמגיע בהם: בוצעו בפועל
function doneDays(w) {
  const t = todayKey();
  return sortedDays(w.days).filter((k) => k < t && k >= SCHEDULE.start && isConfirmed(w.days[k]));
}
function qdoneLine(w) {
  const ks = doneDays(w);
  if (!ks.length) return "";
  const ok = ks.filter((k) => w.days[k]?.hrOk);
  const no = ks.filter((k) => !w.days[k]?.hrOk);
  return `<div class="qdone">
    ${ok.length ? `<div class="qdl"><b>✔ בוצעו (${ok.length}):</b>${ok.map((k) => `<span class="hrdone" title="היום עבר, וכוח אדם אישרו">✔ ${dayShort(k)} ${dm(k)}</span>`).join("")}</div>` : ""}
    ${no.length ? `<div class="qdl"><b>⚠ עברו בלי אישור כוח אדם (${no.length}):</b>${no.map((k) => `<span class="hrpast" title="היום עבר, וכוח אדם לא אישרו אותו">${dayShort(k)} ${dm(k)}</span>`).join("")}</div>` : ""}
  </div>`;
}
// השבוע הקרוב (היום ועוד שישה ימים): כמה ימים אושרו וכמה מחכים, לכל יום
const comingWeek = () => ({ from: todayKey(), to: addDays(todayKey(), 6) });
function weekStrip() {
  const r = comingWeek();
  const rows = workers.map((w) => hrSplitIn(w, r));
  const nOk = rows.reduce((a, x) => a + x.ok.length, 0);
  const nWait = rows.reduce((a, x) => a + x.wait.length, 0);
  const keys = [];
  for (let k = r.from; k <= r.to; k = addDays(k, 1)) keys.push(k);
  return `<div class="card qweek" id="qweek">
    <div class="row"><b>📅 השבוע הקרוב · ${dm(r.from)}–${dm(r.to)}</b><span class="spacer"></span><span class="hwok">✓ ${nOk} אושרו</span><span class="hwwait">⏳ ${nWait} מחכים</span></div>
    <div class="hwdays">${keys.map((k) => {
      const ok = rows.filter((x) => x.ok.includes(k)).length;
      const wait = rows.filter((x) => x.wait.includes(k)).length;
      return `<button type="button" class="hwday ${wait ? "wait" : ok ? "ok" : ""}" data-qwd="${k}"><b>${dayShort(k)} ${dm(k)}</b><span>✓ ${ok}</span><span>${wait ? `⏳ ${wait}` : "&nbsp;"}</span></button>`;
    }).join("")}</div>
    <div class="muted">לחיצה על יום פותחת את הרשימה: מי אושר ומי עוד מחכה לאישור כוח אדם.</div>
  </div>`;
}
// בקשות למלא וקישורים לעריכה: כמה נשלחו ומתי, כדי שיהיה ברור למי נשלחה בקשה נוספת
function requestLine(w, ob) {
  const f = w.flow || {};
  const part = (n, at, outId, one, more) => {
    if (!n) return "";
    const o = ob[outId];
    const st = o && o.status === "ready" ? " · מוכנה, עוד לא נשלחה" : o && outOk(o) ? ` · נשלחה ${fmtTime(o.sentAt || at)}` : at ? ` · הוכנה ${fmtTime(at)}` : "";
    return `<span class="qreq ${n > 1 ? "more" : ""}">${n > 1 ? `🔁 ${more} (${n} פעמים)` : one}${esc(st)}</span>`;
  };
  const a = part(f.inviteCount || 0, f.inviteAt, f.inviteOut, "📨 נשלחה בקשה למלא", "בקשה נוספת למלא");
  const b = part(f.editCount || 0, f.editAt, f.editOut, "✏️ נשלח קישור לעריכה", "קישור נוסף לעריכה");
  return a || b ? `<div class="qreqs">${a}${b}</div>` : "";
}
const askedAgain = (w) => (w.flow?.inviteCount || 0) > 1 || (w.flow?.editCount || 0) > 1 || ((w.flow?.inviteCount || 0) && (w.flow?.editCount || 0));
function openHrWeeks(range = null) {
  const t0 = todayKey();
  const ranges = { this: thisWeek(), next: nextWeek() };
  let cur = range ? "" : "next";
  const m = modal(`<h3>אילו ימים כוח אדם אישרו</h3>
    <div class="muted">ימים שהחיילים מגיעים בטווח: ✓ ירוק אושר בכוח אדם, צהוב עוד לא אושר.</div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:8px;align-items:flex-end">
      <button class="btn btn-small" data-hw="this">השבוע (${dm(ranges.this.from)}–${dm(ranges.this.to)})</button>
      <button class="btn btn-small" data-hw="next">השבוע הבא (${dm(ranges.next.from)}–${dm(ranges.next.to)})</button>
      <div><label for="hwfrom">מיום</label><input id="hwfrom" type="date"></div>
      <div><label for="hwto">עד יום</label><input id="hwto" type="date"></div>
    </div>
    <div id="hwsum" style="margin-top:8px"></div>
    <div id="hwdays" class="hwdays"></div>
    <div id="hwlist" class="blist"></div>
    <div class="row" style="gap:8px;margin-top:10px">
      <button class="btn btn-primary" id="hwboard">🪖 דף אישור לכוח אדם (כל התקופה)</button>
      <span class="spacer"></span><button class="btn" id="hwclose">סגירה</button>
    </div>`, true);
  const $ = (id) => m.querySelector(id);
  const build = () => {
    let from = $("#hwfrom").value || ranges[cur]?.from || t0;
    let to = $("#hwto").value || ranges[cur]?.to || addDays(from, 6);
    if (to < from) [from, to] = [to, from];
    m.querySelectorAll("[data-hw]").forEach((b) => b.classList.toggle("btn-primary", ranges[b.dataset.hw].from === from && ranges[b.dataset.hw].to === to));
    const rows = workers.map((w) => ({ w, ...hrSplitIn(w, { from, to }) })).filter((r) => r.ok.length || r.wait.length);
    const nOk = rows.reduce((a, r) => a + r.ok.length, 0);
    const nWait = rows.reduce((a, r) => a + r.wait.length, 0);
    const pend = rows.filter((r) => r.wait.length).sort((a, b) => a.w.name.localeCompare(b.w.name, "he"));
    const full = rows.filter((r) => !r.wait.length).sort((a, b) => a.w.name.localeCompare(b.w.name, "he"));
    $("#hwsum").innerHTML = rows.length
      ? `<b>${dayShort(from)} ${dm(from)} עד ${dayShort(to)} ${dm(to)}:</b> ${rows.length} חיילים, ${nOk + nWait} ימים. <span class="hwok">✓ ${nOk} אושרו</span> · <span class="hwwait">⏳ ${nWait} מחכים לאישור כוח אדם</span>`
      : `<b>${dayShort(from)} ${dm(from)} עד ${dayShort(to)} ${dm(to)}:</b> אין חיילים שמגיעים בימים האלה.`;
    const keys = [];
    for (let k = from > t0 ? from : t0; k <= to && keys.length < 62; k = addDays(k, 1)) keys.push(k);
    $("#hwdays").innerHTML = keys.map((k) => {
      const ok = rows.filter((r) => r.ok.includes(k)).length;
      const wait = rows.filter((r) => r.wait.includes(k)).length;
      return ok || wait ? `<div class="hwday ${wait ? "wait" : "ok"}" data-hwd="${k}"><b>${dayShort(k)} ${dm(k)}</b><span>✓ ${ok}</span>${wait ? `<span>⏳ ${wait}</span>` : ""}</div>` : "";
    }).join("");
    const row = (r) => `<div class="bitem" data-hwr="${r.w.id}"><b>${esc(r.w.name)}</b><span class="qdays">${[...r.ok, ...r.wait].sort().map((k) => dayChip(r.w, k)).join("")}</span></div>`;
    $("#hwlist").innerHTML = (pend.length ? `<div class="hwhead wait">⏳ מחכים לאישור כוח אדם (${pend.length})</div>${pend.map(row).join("")}` : "")
      + (full.length ? `<div class="hwhead ok">✓ כל הימים אושרו (${full.length})</div>${full.map(row).join("")}` : "");
    $("#hwboard").onclick = () => { m.close(); openBoardModal({ from, to }); };
  };
  const pick = (k) => { cur = k; $("#hwfrom").value = ranges[k].from; $("#hwto").value = ranges[k].to; build(); };
  m.querySelectorAll("[data-hw]").forEach((b) => (b.onclick = () => pick(b.dataset.hw)));
  $("#hwfrom").onchange = build;
  $("#hwto").onchange = build;
  $("#hwclose").onclick = () => m.close();
  if (range) { $("#hwfrom").value = range.from; $("#hwto").value = range.to; build(); } else pick("next");
}

// ===== תצוגה מהירה לטלפון: שם החייל ושלוש הודעות =====
let qFilter = "";
let qSearch = "";
const Q_LABEL = { hrOkSoldier: "זימון אושר", invite: "בקשה למלא", edit: "קישור לעריכה", hr: "לכוח אדם", hrBoard: "דף זימונים לכוח אדם", cmd: "למפקד", summons: "זימון", eve: "תזכורת ערב", daily: "סיכום ערב" };
// ההודעות שמוכנות לשליחה ושייכות לחייל: שלו, או של הבקשה לכוח אדם שהוא בה
function readyFor(w) {
  const f = w.flow || {};
  return readyList().filter((o) => o.workerId === w.id || (f.hrReq && o.hrRequestId === f.hrReq && !o.workerId));
}
function quickState(r) {
  const { w, s, days, needsApproval } = r;
  const f = w.flow || {};
  if (needsApproval) return ["need", r.changed ? "⚠️ הימים השתנו, צריך לזמן שוב" : "⏳ מחכה שתשלח/י לכוח אדם"];
  if (fixedQuiet(w)) return ["ok", "📌 נוכח/ת קבוע א׳–ה׳, לא צריך שיבוץ"];
  if (s.arrival.st === "done") return ["ok", "👍 אישר/ה הגעה"];
  if (f.summonsOut) return ["wait", outOk(outById()[f.summonsOut]) ? "✉ הזימון נשלח, ממתינים לאישור הגעה" : "📤 הזימון מוכן לשליחה"];
  if (f.hrOkAt) return ["need", "✅ כוח אדם אישרו, לשלוח זימון לחייל"];
  if (f.hrReq) return ["wait", "⏳ ממתינים לאישור כוח אדם"];
  if (w.submittedAt && !days.length) return ["muted", "מילא/ה בלי ימים"];
  if (s.filled.st === "wait") return ["wait", "⏳ ממתינים שימלא/תמלא"];
  return ["muted", days.length ? "ימים הוזנו ידנית" : "עוד לא נשלחה בקשה למלא"];
}
function renderQuick(host) {
  const ob = outById();
  const cfg = flow.withDefaults(msgCfg);
  const rows = workers.map((w) => ({ w, ...stagesOf(w, ob) }));
  for (const r of rows) { r.state = quickState(r); r.ready = can.admin ? readyFor(r.w) : []; }
  const todo = (r) => r.needsApproval || r.ready.length > 0 || (!!r.w.flow?.hrOkAt && !r.w.flow?.summonsOut);
  const nofill = (r) => !r.w.submittedAt && !fixedQuiet(r.w);
  const filters = {
    "": ["כולם", () => true],
    todo: [`יש מה לעשות (${rows.filter(todo).length})`, todo],
    nofill: [`עוד לא מילאו (${rows.filter(nofill).length})`, nofill],
    approve: [`לשלוח לכוח אדם (${rows.filter((r) => r.needsApproval).length})`, (r) => r.needsApproval],
    hr: [`ממתינים לכוח אדם (${rows.filter((r) => r.s.hr.st === "wait").length})`, (r) => r.s.hr.st === "wait"],
    wk7: [`מחכים לכוח אדם בשבוע הקרוב (${rows.filter((r) => hrPendingIn(r.w, comingWeek()).length).length})`, (r) => hrPendingIn(r.w, comingWeek()).length > 0],
    again: [`קיבלו בקשה נוספת (${rows.filter((r) => askedAgain(r.w)).length})`, (r) => askedAgain(r.w)],
    nextwk: [`מחכים לכוח אדם בשבוע הבא (${rows.filter((r) => hrPendingIn(r.w, nextWeek()).length).length})`, (r) => hrPendingIn(r.w, nextWeek()).length > 0],
    summons: [`לשלוח זימון (${rows.filter((r) => r.w.flow?.hrOkAt && !outOk(ob[r.w.flow?.summonsOut])).length})`, (r) => r.w.flow?.hrOkAt && !outOk(ob[r.w.flow?.summonsOut])],
  };
  const q = normName(qSearch);
  const list = sortList(rows.filter(filters[qFilter]?.[1] || (() => true)).filter((r) => !q || normName(r.w.name).includes(q)),
    { ...sortPref.quick, info: (r) => sortInfo(r.w, r.needsApproval) });
  const hrNames = recipientsNames("hr");
  const btnReady = (o, w) => `<div class="qmsg">${waBtn(o, `📤 ${esc(Q_LABEL[o.type] || o.type)}${o.toName && o.type !== "invite" && o.type !== "summons" ? ` · ${esc(o.toName)}` : ` ל${esc(firstOf(w.name))}`}`)}
    <details><summary class="muted">הטקסט</summary><div class="qtext">${esc(o.text || "")}</div></details></div>`;
  host.innerHTML = `
    ${can.admin ? readyBanner() + hrWeekBanner() + fixedBanner() + boardsCard() + weekStrip() : ""}
    <div class="qtools">
      <input id="qsearch" type="search" placeholder="חיפוש לפי שם" value="${esc(qSearch)}">
      <select id="qf">${Object.entries(filters).map(([k, [l]]) => `<option value="${k}" ${qFilter === k ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>
      ${sortControls("qsort", sortPref.quick, { admin: can.admin })}
    </div>
    ${can.admin ? `<button class="btn" id="qhrweek" style="width:100%;margin-top:6px">📅 הודעה לכוח אדם: מי מזומן בשבוע הבא (ראשון עד שבת)</button>
    <button class="btn" id="qroster" style="width:100%;margin-top:6px">📋 הודעה למפקד: מי מזומן בשבוע הקרוב</button>
    <button class="btn" id="qboard" style="width:100%;margin-top:6px">🪖 דף אישור זימונים לכוח אדם</button>
    <button class="btn" id="qhrweeks" style="width:100%;margin-top:6px">🗓️ אילו ימים כוח אדם אישרו, לפי שבוע</button>
    <button class="btn" id="qagain" style="width:100%;margin-top:6px">🔁 בקשה חוזרת למלא, לכל מי שעוד לא מילאו (${rows.filter((r) => !r.w.submittedAt && !isFixed(r.w) && phoneOf(r.w) && !r.w.adminLocked).length})</button>` : ""}
    <div class="muted" style="margin:6px 2px">${list.length} מתוך ${rows.length} · ${rows.filter((r) => r.w.submittedAt).length} מילאו${can.admin ? ` · כוח אדם: ${hrNames.length ? esc(hrNames.join(", ")) : `<span class="flag-req">לא הוגדר</span>`}` : ""}</div>
    <div class="qlist">${list.map((r) => {
      const { w, days, needsApproval } = r;
      const f = w.flow || {};
      const hasPhone = !!phoneOf(w);
      const pn = !!pnOf(w);
      const inviteReady = r.ready.some((o) => o.type === "invite");
      const editReady = !!w.editOpen && r.ready.some((o) => o.type === "edit" && (!f.editOut || o.id === f.editOut));
      const summonsReady = r.ready.some((o) => o.type === "summons");
      const okDays = flow.hrOkDays(w, todayKey());
      const okMsgReady = r.ready.some((o) => o.type === "hrOkSoldier");
      const hrWait = f.hrReq && !f.hrOkAt && !r.changed;
      const canSummon = !!f.hrOkAt && !f.summonsOut;
      const locked = !!w.adminLocked || (!w.editOpen && (!!f.approvedAt || !!w.submittedAt));
      return `<div class="qcard st-${r.state[0]}" data-q="${w.id}">
        <div class="qhead"><a href="#" data-worker="${w.id}" class="qname">${esc(w.name)}</a>${tag(w.role, true)}${isFixed(w) ? `<span class="pill st-fixed" title="נוכח/ת קבוע ראשון עד חמישי">📌 קבוע</span>` : ""}</div>
        <div class="qstate">${esc(r.state[1])}</div>
        ${can.admin ? boardLine(w, r.state[1]) : ""}
        ${days.length ? qdaysSplit(w, days) : ""}
        ${qdoneLine(w)}
        ${can.admin ? requestLine(w, outById()) : ""}
        ${can.admin ? `<div class="qact">
          ${inviteReady || w.submittedAt || locked ? "" : `<button class="btn" data-qinv="${w.id}" ${hasPhone ? "" : "disabled"}>${f.inviteCount ? `🔁 בקשה חוזרת למלא (נשלחה ${f.inviteCount === 1 ? "פעם אחת" : `${f.inviteCount} פעמים`})` : "📨 בקשה למלא זמינות"}</button>`}
          ${(w.submittedAt || locked) && !editReady ? `<button class="btn" data-qedit="${w.id}" ${hasPhone ? "" : "disabled"}>${f.editCount ? "🔁 קישור נוסף לעריכת הימים" : "✏️ קישור לעריכת הימים"}</button>` : ""}
          <button class="btn ${needsApproval ? "btn-primary" : ""}" data-qhr="${w.id}" ${days.length && pn ? "" : "disabled"}>🪖 ${r.changed ? "זימון מחדש" : f.hrReq ? "שליחה שוב" : "בקשת זימון"} לכוח אדם</button>
          ${hrWait ? `<button class="btn" data-qhrok="${w.id}">✔ כוח אדם אישרו</button>` : ""}
          ${summonsReady ? "" : `<button class="btn ${canSummon ? "btn-primary" : ""}" data-qsum="${w.id}" ${canSummon ? "" : "disabled"}>✅ הודעת זימון לחייל</button>`}
          ${okDays.length && !okMsgReady ? `<button class="btn" data-qhok="${w.id}" ${hasPhone ? "" : "disabled"}>📣 זימון המילואים שלך אושר (${okDays.length} ימים)</button>` : ""}
        </div>
        ${!hasPhone ? `<div class="flag-req">אין טלפון</div>` : ""}${!pn && days.length ? `<div class="flag-req">חסר מספר אישי, אי אפשר לשלוח לכוח אדם</div>` : ""}
        ${r.ready.length ? `<div class="qready">${r.ready.map((o) => btnReady(o, w)).join("")}</div>` : ""}` : ""}
      </div>`;
    }).join("") || `<p class="muted">אין חיילים${qFilter || qSearch ? " שמתאימים לחיפוש" : ""}.</p>`}</div>
    ${can.admin ? `<div class="muted" style="margin-top:8px">כל כפתור מכין הודעה. אחר כך לוחצים על הכפתור הירוק: הוואטסאפ נפתח עם הטקסט, ושם לוחצים שליחה.</div>` : ""}`;
  const s = host.querySelector("#qsearch");
  s.oninput = () => { qSearch = s.value; const pos = s.selectionStart; render(); const n = document.getElementById("qsearch"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
  host.querySelector("#qf").onchange = (e) => { qFilter = e.target.value; render(); };
  bindSort(host, "qsort", "quick");
  host.querySelectorAll("[data-worker]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openWorker(a.dataset.worker); }));
  if (!can.admin) return;
  bindBanner(host);
  bindFixedBanner(host);
  host.querySelector("#qroster").onclick = () => openRoster();
  host.querySelector("#qboard").onclick = () => openBoardModal();
  host.querySelector("#qhrweeks").onclick = () => openHrWeeks();
  host.querySelector("#qhrweek").onclick = () => openHrWeekMsg();
  host.querySelectorAll("[data-hrweek]").forEach((b) => (b.onclick = () => openHrWeekMsg()));
  host.querySelectorAll("[data-qwd]").forEach((b) => (b.onclick = () => openHrWeeks(comingWeek())));
  host.querySelector("#qagain").onclick = () => {
    const ids = workers.filter((w) => !w.submittedAt && !isFixed(w) && phoneOf(w) && !w.adminLocked).map((w) => w.id);
    if (!ids.length) return toast("כולם כבר מילאו");
    sendInvites(ids);
  };
  bindBoards(host);
  bindSend(host, (a) => { a.textContent = "✓ נפתח בוואטסאפ"; a.classList.remove("btn-wa"); });
  host.querySelectorAll("[data-qinv]").forEach((b) => (b.onclick = () => sendInvites([b.dataset.qinv], { quick: true })));
  host.querySelectorAll("[data-qedit]").forEach((b) => (b.onclick = () => { b.disabled = true; sendEditLink(b.dataset.qedit); }));
  host.querySelectorAll("[data-qhr]").forEach((b) => (b.onclick = () => approveWorkers([b.dataset.qhr], { quick: true, force: true })));
  host.querySelectorAll("[data-qhrok]").forEach((b) => (b.onclick = () => hrConfirmManual(b.dataset.qhrok)));
  host.querySelectorAll("[data-qhok]").forEach((b) => (b.onclick = async () => {
    b.disabled = true;
    try {
      const q = await flow.queueHrOkMessage(b.dataset.qhok, cfg, me.email);
      toast(q.created ? "ההודעה מוכנה. לוחצים על הכפתור הירוק כדי לשלוח" : "הודעה עם אותם ימים כבר הוכנה");
    } catch (e) {
      console.error(e);
      toast(`לא הצליח: ${e.message}`, 6000);
      b.disabled = false;
    }
  }));
  host.querySelectorAll("[data-qsum]").forEach((b) => (b.onclick = async () => {
    const w = allWorkers.find((x) => x.id === b.dataset.qsum);
    if (!w?.flow?.hrReq) return;
    b.disabled = true;
    try {
      await flow.queueSummons(w.id, w.flow.hrReq, cfg);
      toast("הזימון מוכן. לוחצים על הכפתור הירוק כדי לשלוח");
    } catch (e) {
      console.error(e);
      toast(`לא הצליח: ${e.message}`, 6000);
      b.disabled = false;
    }
  }));
}
const firstOf = (name) => String(name || "").trim().split(/\s+/)[0] || "";
const recipientsNames = (role) => (msgCfg.recipients || []).filter((r) => r[role] && r.phone).map((r) => r.name || phonePretty(r.phone));

// כוח אדם אישרו בטלפון: סימון ידני, ואז מוכן זימון לחייל
async function hrConfirmManual(id) {
  const w = allWorkers.find((x) => x.id === id);
  const reqId = w?.flow?.hrReq;
  if (!reqId) return;
  const req = hrReqs.find((r) => r.id === reqId);
  const names = (req?.workers || [id]).map((x) => allWorkers.find((y) => y.id === x)?.name).filter(Boolean);
  if (!confirm(`לסמן שכוח אדם אישרו את הבקשה?\n\n${names.join("\n")}\n\nאחרי הסימון תוכן הודעת זימון לכל מי שבבקשה.`)) return;
  try {
    await flow.markHrConfirmed(reqId, flow.withDefaults(msgCfg), me.email);
    toast("סומן. ההודעות הבאות מוכנות לשליחה", 4000);
  } catch (e) {
    console.error(e);
    toast(`לא הצליח: ${e.message}`, 6000);
  }
}

// ===== לוח שנה לחודש קדימה: מי שובץ ומי לא =====
let monthTeam = "";
// צבע של יום בחודש קדימה: אושר מיל (כוח אדם אישרו), נשלח לכוח אדם, לא אושר, אולי/בתיאום, קבוע א׳–ה׳
function dayMark(w, k) {
  const d = w.days[k];
  const f = w.flow || {};
  if (d.fixed) return ["fix", "קבוע/ה א׳–ה׳"];
  if (!isConfirmed(d)) return ["tent", STATUSES[d.s]?.label || "סימן/ה"];
  if (d.hrOk || (f.hrOkAt && (f.approvedDays || []).includes(k))) return ["ok", "אושר מיל"];
  if (f.hrReq && (f.approvedDays || []).includes(k)) return ["sent", "נשלח לכוח אדם, עוד לא אושר"];
  return ["pend", "לא אושר עדיין"];
}
const MARK_ORDER = { ok: 0, sent: 1, pend: 2, tent: 3, fix: 4 };
const marked = (d) => !!d?.s && d.s !== "off"; // סימן/ה זמינות ביום (כל סטטוס חוץ מ"לא מגיע/ה")
function renderMonth(host) {
  const start = todayKey();
  const end = addDays(start, 30);
  const pool = workers.filter((w) => !monthTeam || w.role === monthTeam).map((w) => withFixed(w, start, end));
  const byDay = {};
  for (let k = start; k <= end; k = addDays(k, 1)) {
    byDay[k] = pool.filter((w) => marked(w.days?.[k]))
      .sort((a, b) => MARK_ORDER[dayMark(a, k)[0]] - MARK_ORDER[dayMark(b, k)[0]] || a.name.localeCompare(b.name, "he"));
  }
  const daysOf = (w) => Object.keys(byDay).filter((k) => byDay[k].includes(w));
  const real = (w) => daysOf(w).some((k) => !w.days[k].fixed);
  const none = pool.filter((w) => !daysOf(w).length);
  const some = pool.filter(real).sort((a, b) => daysOf(b).length - daysOf(a).length || a.name.localeCompare(b.name, "he"));
  const okDays = (w) => daysOf(w).filter((k) => dayMark(w, k)[0] === "ok").length;
  let cells = "";
  for (let k = weekStart(start); k <= addDays(weekStart(end), 6); k = addDays(k, 1)) {
    if (k < start || k > end) { cells += `<div class="mcell out"></div>`; continue; }
    const list = byDay[k];
    const conf = list.filter((w) => isConfirmed(w.days[k])).length;
    const team = settings.teams.reduce((n, t) => n + (monthTeam && t.name !== monthTeam ? 0 : Number(t.required || 0)), 0);
    const short = !isWeekend(k) && team && conf < team;
    cells += `<button class="mcell ${k === start ? "today" : ""} ${isWeekend(k) ? "wkend" : ""} ${short ? "short" : ""}" data-mday="${k}">
      <div class="mtop"><span class="mdate">${dm(k)}</span><span class="mcount ${list.length ? "" : "zero"}" title="${conf} מגיעים מתוך ${list.length} שסימנו">${list.length}</span></div>
      <div class="mnames">${list.map((w) => { const [c, l] = dayMark(w, k); return `<span class="mn ${c}" title="${esc(`${w.name} · ${l}`)}">${esc(firstOf(w.name))}</span>`; }).join("")}</div>
    </button>`;
  }
  host.innerHTML = `
    <div class="filters"><b>${dm(start)} עד ${dm(end)}</b>
      <select id="mteam"><option value="">כל הצוותים</option>${settings.teams.map((t) => `<option ${monthTeam === t.name ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
      <span class="muted">כל מי שסימן זמינות. לחיצה על יום מציגה את כולם</span></div>
    <div class="month">
      ${["א", "ב", "ג", "ד", "ה", "ו", "ש"].map((d) => `<div class="mhead">${d}</div>`).join("")}
      ${cells}
    </div>
    <div class="legend"><span class="mn ok">אושר מיל</span><span class="mn sent">נשלח לכוח אדם, עוד לא אושר</span><span class="mn pend">לא אושר עדיין</span><span class="mn tent">אולי / בתיאום</span><span>אדום = מתחת לתקן</span></div>
    <div class="layout2">
      <div class="card"><b>לא סימנו אף יום בחודש הקרוב (${none.length})</b>
        <div style="margin-top:6px">${none.map((w) => `<a href="#" class="chip" data-worker="${w.id}">${esc(w.name)}</a>`).join("") || `<span class="muted">כולם סימנו לפחות יום אחד</span>`}</div></div>
      <div class="card"><b>סימנו (${some.length})</b>
        <div style="margin-top:6px">${some.map((w) => { const n = daysOf(w).length, ok = okDays(w);
          return `<a href="#" class="chip ${ok === n ? "mchip-ok" : ok ? "mchip-part" : "mchip-pend"}" data-worker="${w.id}" title="${ok} מתוך ${n} ימים אושרו">${esc(w.name)} · ${n}${ok ? ` (${ok === n ? "אושר" : `${ok} אושרו`})` : ""}</a>`; }).join("") || `<span class="muted">אין שיבוצים</span>`}</div>
        </div>
    </div>`;
  host.querySelector("#mteam").onchange = (e) => { monthTeam = e.target.value; render(); };
  host.querySelectorAll("[data-worker]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); openWorker(a.dataset.worker); }));
  host.querySelectorAll("[data-mday]").forEach((b) => (b.onclick = () => openMonthDay(b.dataset.mday, pool)));
}
function openMonthDay(k, pool) {
  const yes = pool.filter((w) => marked(w.days?.[k]))
    .sort((a, b) => MARK_ORDER[dayMark(a, k)[0]] - MARK_ORDER[dayMark(b, k)[0]] || a.name.localeCompare(b.name, "he"));
  const no = pool.filter((w) => !marked(w.days?.[k]));
  const conf = yes.filter((w) => isConfirmed(w.days[k])).length;
  const m = modal(`<h2 style="margin-top:0">יום ${dayFull(k)} ${dm(k)}</h2>
    <b>סימנו (${yes.length})</b> <span class="muted">${conf} מגיעים</span>
    <div class="mday-list">${yes.map((w) => { const [c, l] = dayMark(w, k); const d = w.days[k];
      return `<div class="row"><a href="#" data-worker="${w.id}">${esc(w.name)}</a>${tag(w.role, true)}<span class="spacer"></span><span class="mn ${c}">${esc(l)}</span>${d.s !== "come" && isConfirmed(d) ? `<span class="muted">${esc(STATUSES[d.s]?.label || "")}</span>` : ""}</div>`; }).join("") || `<div class="muted">אף אחד</div>`}</div>
    <b>לא סימנו (${no.length})</b>
    <div style="margin-top:6px">${no.map((w) => `<a href="#" class="chip" data-worker="${w.id}">${esc(w.name)}${w.days?.[k]?.s === "off" ? " · לא מגיע/ה" : ""}</a>`).join("") || `<span class="muted">כולם סימנו</span>`}</div>
    <div class="row" style="margin-top:10px"><span class="spacer"></span><button class="btn" id="mdclose">סגירה</button></div>`, true);
  m.querySelectorAll("[data-worker]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); m.close(); openWorker(a.dataset.worker); }));
  m.querySelector("#mdclose").onclick = () => m.close();
}

// ===== הודעות: נמענים, הגדרות, תבניות, הודעות לערב ויומן =====
function renderMessaging(host) {
  initTips();
  const cfgv = (k, d) => (msgCfg[k] !== undefined && msgCfg[k] !== "" ? msgCfg[k] : d);
  const recips = (msgCfg.recipients && msgCfg.recipients.length) ? msgCfg.recipients
    : [{ name: "כוח אדם", phone: "", hr: true }, { name: "אברהם", phone: "", cmd: true, daily: true }, { name: "אני", phone: "", daily: true }];
  const tpls = msgCfg.templates || {};
  const ready = readyList();
  host.innerHTML = `
    <div class="card">
      <div class="row"><b>📤 לשליחה (${ready.length})</b><span class="spacer"></span>
        <button class="btn" id="meve" hidden title="תזכורת לכל מי שמגיע מחר, וסיכום למפקד">🌙 הכנת הודעות לערב</button>
        <button class="btn" id="mtest">הודעת בדיקה</button></div>
      <div class="muted">ההודעות לא יוצאות לבד. לוחצים "שליחה בוואטסאפ", הוואטסאפ שלך נפתח עם המספר ועם הטקסט, ושם לוחצים שליחה.</div>
      <table class="staff" style="margin-top:8px"><tbody>
      ${ready.map((o) => `<tr data-tip="${esc(o.text || "")}"><td>${esc(fmtTime(o.createdAt))}</td><td>${esc(TYPE_LABEL[o.type] || o.type)}</td>
        <td>${esc(o.toName || "")} <span class="muted" style="direction:ltr;display:inline-block">${esc(phonePretty(o.to))}</span></td>
        <td>${waBtn(o)} <button class="btn btn-small" data-cancel="${o.id}">ביטול</button></td></tr>`).join("") || `<tr><td class="muted">אין הודעות שמחכות.</td></tr>`}
      </tbody></table>
    </div>

    <div class="card">
      <b>למי נשלח מה</b>
      <div class="muted">כוח אדם מקבלים את הזימונים עם קישור לאישור קבלה. המפקד מקבל עדכון כשנשלח, ועוד אחד כשכוח אדם אישרו. סיכום ערב = מי מגיע מחר.</div>
      <table class="staff" style="margin-top:8px"><thead><tr><th style="text-align:right">שם</th><th>טלפון</th><th>כוח אדם</th><th>מפקד</th><th>סיכום ערב</th><th></th></tr></thead><tbody id="rbody">
      ${recips.map((r, i) => `<tr data-ri="${i}">
        <td><input type="text" class="rn" maxlength="40" value="${esc(r.name || "")}"></td>
        <td><input type="tel" class="rp" style="direction:ltr;text-align:right" value="${esc(phonePretty(r.phone || ""))}" placeholder="050-0000000"></td>
        <td style="text-align:center"><input type="checkbox" class="rhr" ${r.hr ? "checked" : ""}></td>
        <td style="text-align:center"><input type="checkbox" class="rcmd" ${r.cmd ? "checked" : ""}></td>
        <td style="text-align:center"><input type="checkbox" class="rdaily" ${r.daily ? "checked" : ""}></td>
        <td><button class="btn btn-small" data-rdel="${i}" title="הסרה">✕</button></td></tr>`).join("")}
      </tbody></table>
      <button class="btn btn-small" id="radd">+ נמען</button>
    </div>

    <div class="card">
      <b>הגדרות</b>
      <div class="row" style="align-items:flex-end">
        <div style="flex:1;min-width:130px"><label for="mhours">שעות</label><input id="mhours" type="text" maxlength="20" value="${esc(cfgv("hours", INFO.hours))}"></div>
        <div style="flex:1;min-width:130px"><label for="mpark">חניה</label><input id="mpark" type="text" maxlength="40" value="${esc(cfgv("parking", INFO.parking))}"></div>
        <div style="flex:1;min-width:130px"><label for="msig">חתימה</label><input id="msig" type="text" maxlength="40" value="${esc(cfgv("signature", "המעבדה"))}"></div>
      </div>
      <label for="msum">מתי הזימון הסופי מוכן לעובד</label>
      <select id="msum"><option value="hr" ${msgCfg.summonsAfter !== "approve" ? "selected" : ""}>אחרי שכוח אדם מאשרים (מומלץ)</option><option value="approve" ${msgCfg.summonsAfter === "approve" ? "selected" : ""}>מיד כשאני מאשר/ת</option></select>
      <label hidden style="display:none;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="meveon" ${msgCfg.eveReminder !== false ? "checked" : ""} style="width:auto"> בהודעות לערב: תזכורת לכל עובד שמגיע מחר</label>
      <label for="mwin">כמה ימים קדימה העובד רואה בדף</label><input id="mwin" type="number" min="7" max="62" value="${esc(cfgv("windowDays", 31))}" style="width:100px">
    </div>

    <details class="card"><summary><b>נוסח ההודעות</b> <span class="muted">(אפשר לערוך)</span></summary>
      <div class="muted" style="margin-top:6px">מה שבסוגריים מסולסלים מתמלא לבד. למשל {שם}, {תאריכים}, {קישור}. שדה ריק = הנוסח הרגיל.</div>
      ${Object.entries(TEMPLATE_INFO).map(([k, info]) => `<div class="tpl">
        <div class="row"><label for="tpl_${k}" style="margin:0">${esc(info.label)}</label><span class="spacer"></span><button class="btn btn-small" data-treset="${k}">נוסח רגיל</button></div>
        <textarea id="tpl_${k}" data-tpl="${k}" style="min-height:120px">${esc(tpls[k] || DEFAULT_TEMPLATES[k])}</textarea>
        <div class="muted">${info.vars.map((v) => `{${esc(v)}}`).join(" ")}</div></div>`).join("")}
    </details>

    <div class="row" style="margin:10px 0"><button class="btn btn-primary" id="msave">שמירת ההגדרות</button></div>

    <div class="card" style="overflow:auto">
      <b>יומן הודעות</b> <span class="muted">(${outbox.length} אחרונות. ריחוף על שורה מציג את הטקסט, 📋 מעתיק אותו)</span>
      <table class="staff" style="margin-top:8px"><thead><tr><th style="text-align:right">זמן</th><th>סוג</th><th>אל</th><th>מצב</th><th></th></tr></thead><tbody>
      ${outbox.slice(0, 200).map((o) => `<tr data-tip="${esc(o.text || "")}">
        <td>${esc(fmtTime(o.sentAt || o.createdAt))}</td><td>${esc(TYPE_LABEL[o.type] || o.type)}</td><td>${esc(o.toName || phonePretty(o.to))}</td>
        <td>${outboxPill(o)}</td>
        <td><button class="btn btn-small" data-copyout="${o.id}" title="העתקת הטקסט (כולל הקישורים)">📋</button>
            ${o.status === "sent" ? `<button class="btn btn-small" data-unsend="${o.id}" title="אם בסוף לא נשלח">החזרה לשליחה</button>` : ""}
            ${o.status === "cancelled" ? `<button class="btn btn-small" data-unsend="${o.id}">שחזור</button>` : ""}</td></tr>`).join("") || `<tr><td class="muted">עוד אין הודעות.</td></tr>`}
      </tbody></table>
    </div>`;

  bindSend(host);
  const readRecips = () => [...host.querySelectorAll("#rbody tr")].map((tr) => ({
    name: tr.querySelector(".rn").value.trim(),
    phoneRaw: tr.querySelector(".rp").value.trim(),
    phone: intlPhone(tr.querySelector(".rp").value),
    hr: tr.querySelector(".rhr").checked, cmd: tr.querySelector(".rcmd").checked, daily: tr.querySelector(".rdaily").checked,
  })).filter((r) => r.name || r.phoneRaw);
  host.querySelector("#radd").onclick = () => {
    const tb = host.querySelector("#rbody");
    const i = tb.children.length;
    tb.appendChild(el(`<table><tbody><tr data-ri="${i}"><td><input type="text" class="rn" maxlength="40"></td>
      <td><input type="tel" class="rp" style="direction:ltr;text-align:right" placeholder="050-0000000"></td>
      <td style="text-align:center"><input type="checkbox" class="rhr"></td><td style="text-align:center"><input type="checkbox" class="rcmd"></td>
      <td style="text-align:center"><input type="checkbox" class="rdaily"></td><td><button class="btn btn-small" data-rdel="${i}">✕</button></td></tr></tbody></table>`).querySelector("tr"));
  };
  host.querySelector("#rbody").onclick = (e) => { if (e.target.dataset.rdel !== undefined) e.target.closest("tr").remove(); };
  host.querySelectorAll("[data-treset]").forEach((b) => (b.onclick = () => { host.querySelector(`#tpl_${b.dataset.treset}`).value = DEFAULT_TEMPLATES[b.dataset.treset]; }));
  host.querySelector("#msave").onclick = async () => {
    const rs = readRecips();
    const badPhone = rs.find((r) => r.phoneRaw && !r.phone);
    if (badPhone) return toast(`הטלפון של ${badPhone.name || "נמען"} לא תקין`);
    const templates = {};
    host.querySelectorAll("[data-tpl]").forEach((t) => { if (t.value.trim() && t.value.trim() !== DEFAULT_TEMPLATES[t.dataset.tpl].trim()) templates[t.dataset.tpl] = t.value; });
    const d = {
      recipients: rs.map(({ phoneRaw, ...r }) => r),
      hours: host.querySelector("#mhours").value.trim() || INFO.hours,
      parking: host.querySelector("#mpark").value.trim() || INFO.parking,
      signature: host.querySelector("#msig").value.trim(),
      summonsAfter: host.querySelector("#msum").value,
      eveReminder: host.querySelector("#meveon").checked,
      windowDays: Math.min(62, Math.max(7, Number(host.querySelector("#mwin").value) || 31)),
      templates, updatedAt: serverTimestamp(), updatedBy: me.email,
    };
    try {
      await setDoc(doc(db, "config", "messaging"), d, { mergeFields: Object.keys(d) });
      toast("נשמר");
    } catch (e) {
      console.error(e);
      toast("השמירה נכשלה");
    }
  };
  host.querySelector("#meve").onclick = async () => {
    try {
      const r = await flow.evening(workers, priv, flow.withDefaults(msgCfg), { by: me.email });
      if (!r.coming) return toast(`אין אף אחד שמגיע מחר (${dm(r.tomorrow)})`);
      toast(`מחר ${dm(r.tomorrow)}: ${r.coming} מגיעים. הוכנו ${r.eve} תזכורות ו־${r.daily} סיכומים${!r.eve && !r.daily ? " (כבר הוכנו קודם)" : ""}`, 6000);
      setTimeout(openSendQueue, 400);
    } catch (e) {
      console.error(e);
      toast(`לא הצליח: ${e.message}`);
    }
  };
  host.querySelector("#mtest").onclick = async () => {
    const to = intlPhone(prompt("לאיזה מספר לשלוח הודעת בדיקה?", "") || "");
    if (!to) return;
    try {
      await flow.queue(`test_${Date.now()}`, { type: "test", to, toName: "בדיקה", text: `הודעת בדיקה ממערכת ${INFO.unitName} ✅` }, me.email);
      setTimeout(openSendQueue, 300);
    } catch (e) {
      console.error(e);
      toast(`לא הצליח: ${e.message}`);
    }
  };
  host.querySelectorAll("[data-copyout]").forEach((b) => (b.onclick = async () => {
    const o = outbox.find((x) => x.id === b.dataset.copyout);
    await copyText(o?.text || "");
    toast("הועתק");
  }));
  host.querySelectorAll("[data-unsend]").forEach((b) => (b.onclick = () => {
    flow.markReady(b.dataset.unsend).catch((e) => { console.error(e); toast("לא הצליח"); });
  }));
  host.querySelectorAll("[data-cancel]").forEach((b) => (b.onclick = () => {
    flow.cancelMessage(b.dataset.cancel).catch((e) => { console.error(e); toast("לא הצליח"); });
  }));
}

// ===== הרשאות: רק הבעלים מוסיפים מיילים =====
function inviteMail(email, role) {
  const url = `${location.origin}/admin`;
  const subject = `גישה למערכת ${INFO.unitName}`;
  const body = `שלום,\n\nהוספתי אותך למערכת ${INFO.unitName} (${ROLE_LABEL[role] || role}).\n\nנכנסים כאן עם חשבון Google של ${email}:\n${url}\n\n${me.email}`;
  return {
    gmail: `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
    mailto: `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`,
  };
}
function renderAccess(host) {
  const order = { admin: 0, editor: 1, viewer: 2 };
  const list = [...accessList].sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || a.id.localeCompare(b.id));
  const opts = (v) => ["viewer", "editor", "admin"].map((r) => `<option value="${r}" ${v === r ? "selected" : ""}>${ROLE_LABEL[r]}</option>`).join("");
  host.innerHTML = `<div class="card">
    <b>מי נכנס לדף הניהול</b>
    <div class="muted">את/ה (${esc(me.email)}) הבעלים, תמיד עם הכל. מישהו נוסף נכנס רק אם המייל שלו כאן, ורק עם חשבון Google של אותו מייל. אין הרשמה פתוחה.<br>
      צפייה = רואה את הלוח והטבלאות, בלי מספר אישי וטלפון. עריכה = גם משבץ/ת ימים ומוסיף/ה הערות. מנהל/ת = הכל, כולל הודעות ומספרים אישיים (בלי לשנות הרשאות).</div>
    <div class="row" style="align-items:flex-end;margin-top:10px">
      <div style="flex:2;min-width:200px"><label for="anew">מייל</label><input id="anew" type="email" style="direction:ltr" placeholder="name@gmail.com" maxlength="120"></div>
      <div style="flex:1;min-width:120px"><label for="anewr">הרשאה</label><select id="anewr">${opts("viewer")}</select></div>
      <div style="flex:2;min-width:160px"><label for="anewn">שם <span class="muted">(לא חובה)</span></label><input id="anewn" type="text" maxlength="60"></div>
      <button class="btn btn-primary" id="aadd">הוספה ושליחת הזמנה</button>
    </div>
    <table class="staff" style="margin-top:12px"><thead><tr><th style="text-align:right">מייל</th><th>שם</th><th>הרשאה</th><th></th></tr></thead><tbody>
    ${list.map((u) => `<tr><td style="direction:ltr;text-align:right">${esc(u.id)}</td><td>${esc(u.name || "")}</td>
      <td><select data-role="${esc(u.id)}" style="width:auto">${opts(u.role)}</select><div class="muted">נוסף ${esc(fmtTime(u.addedAt))}</div></td>
      <td><div class="row" style="flex-wrap:nowrap"><a class="btn btn-small" target="_blank" rel="noopener" href="${esc(inviteMail(u.id, u.role).gmail)}">✉️ הזמנה ב־Gmail</a>
        <a class="btn btn-small" href="${esc(inviteMail(u.id, u.role).mailto)}">אפליקציית מייל</a>
        <button class="btn btn-small btn-danger" data-adel="${esc(u.id)}">הסרה</button></div></td></tr>`).join("") || `<tr><td class="muted" colspan="4">עוד לא נוספו מיילים.</td></tr>`}
    </tbody></table></div>`;
  host.querySelector("#aadd").onclick = async () => {
    const email = host.querySelector("#anew").value.trim().toLowerCase();
    const role = host.querySelector("#anewr").value;
    if (!/^[^@/\s]+@[^@/\s]+\.[^@/\s]+$/.test(email)) return toast("כתובת מייל לא תקינה");
    if (email === me.email) return toast("זה המייל שלך, יש לך כבר הכל");
    if (role === "admin" && !confirm(`לתת ל־${email} הרשאת מנהל/ת מלאה (כולל הודעות ומספרים אישיים)?`)) return;
    try {
      await setDoc(doc(db, "access", email), { role, name: host.querySelector("#anewn").value.trim().slice(0, 60), addedAt: serverTimestamp(), addedBy: me.email });
      window.open(inviteMail(email, role).gmail, "_blank", "noopener");
      toast("נוסף. נפתח מייל הזמנה מוכן ב־Gmail, לוחצים שם שליחה", 6000);
    } catch (e) {
      console.error(e);
      toast("לא הצליח");
    }
  };
  host.querySelectorAll("[data-role]").forEach((sel) => (sel.onchange = async () => {
    const u = accessList.find((x) => x.id === sel.dataset.role);
    if (sel.value === "admin" && !confirm(`לתת ל־${u.id} הרשאת מנהל/ת מלאה?`)) { sel.value = u.role; return; }
    try {
      await updateDoc(doc(db, "access", u.id), { role: sel.value });
      toast("עודכן");
    } catch (e) {
      console.error(e);
      toast("לא הצליח");
    }
  }));
  host.querySelectorAll("[data-adel]").forEach((b) => (b.onclick = async () => {
    if (!confirm(`להסיר את הגישה של ${b.dataset.adel}?`)) return;
    try {
      await deleteDoc(doc(db, "access", b.dataset.adel));
      toast("הוסר");
    } catch (e) {
      console.error(e);
      toast("לא הצליח");
    }
  }));
}

// ===== דוח שבועי לשיתוף =====
async function shareReport(wk) {
  const keys = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(wk, i)).filter((k) => k >= SCHEDULE.start && k <= SCHEDULE.end);
  const days = keys.map((k) => ({
    key: k,
    teams: settings.teams.map((t) => ({
      name: t.name, color: t.color, required: isWeekend(k) ? 0 : Number(t.required || 0),
      people: workers.map((w) => withFixed(w)).filter((w) => w.role === t.name && w.days?.[k]?.s).map((w) => ({
        name: w.name, s: w.days[k].s, ok: !!w.days[k].ok,
      })),
    })).filter((t) => t.required || t.people.length),
  })).filter((d) => !isWeekend(d.key) || d.teams.length);
  const ref = doc(collection(db, "reports"));
  try {
    await setDoc(ref, {
      week: wk, title: `${INFO.unitName} · שבוע ${weekLabel(wk)}`, hours: INFO.hours, parking: INFO.parking,
      days, createdBy: me.email, createdAt: serverTimestamp(),
    });
  } catch (e) {
    console.error(e);
    return toast("לא הצלחתי ליצור דוח");
  }
  const link = `${location.origin}/report?id=${ref.id}`;
  const m = modal(`<h2 style="margin-top:0">דוח שבועי ${weekLabel(wk)}</h2>
    <div class="muted">תמונת מצב של השבוע כרגע. מי שיש לו את הקישור רואה את הדוח (בלי מספר אישי וטלפון). אם השיבוץ משתנה, יוצרים דוח חדש.</div>
    <div class="linkbox" style="margin-top:8px">${esc(link)}</div>
    <div class="row" style="margin-top:10px"><button class="btn btn-primary" id="rcopy">העתקה</button>
      <a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(waLink("", `השיבוץ לשבוע ${weekLabel(wk)}:\n${link}`))}">שיתוף בוואטסאפ</a>
      <a class="btn" target="_blank" rel="noopener" href="${esc(link)}">פתיחה</a><span class="spacer"></span><button class="btn" id="rclose">סגירה</button></div>`);
  m.querySelector("#rcopy").onclick = async () => { await copyText(link); toast("הקישור הועתק"); };
  m.querySelector("#rclose").onclick = () => m.close();
}
