// דף העובד: נכנסים מהקישור האישי, ממלאים פרטים, מסמנים ימים, נועלים ושולחים.
// הדף רואה רק את הקישור של העובד עצמו (link.js). המספר האישי נבדק בכללי האבטחה של המסד.
import {
  configMissing, INFO, weekStart, addDays, isWeekend, dayFull, dayShort, dm, esc, toast, el, intlPhone, normPn,
} from "./common.js";
import { fmtDate, dayNameOf } from "./templates.js";
import { linkPeek, linkOpen, linkSave, viewOf, LinkError } from "./link.js";

const app = document.getElementById("app");
const titleEl = document.getElementById("title");
const infoEl = document.getElementById("info");
document.title = INFO.unitName;

const T = new URLSearchParams(location.search).get("t") || "";
let me = null; // { first, last, pn, phone } בזיכרון בלבד
let view = null; // מה שהשרת החזיר
let sel = new Set(); // הימים המסומנים
let mode = "edit"; // edit | review

const errText = (e) => (e instanceof LinkError ? e.message : "משהו השתבש. בדקו את החיבור ונסו שוב.");

start();

async function start() {
  setTitle("");
  if (configMissing) return fatal("האתר עוד לא הוגדר. צריך למלא את public/js/config.js (ראו README).");
  if (!T) return fatal("הקישור לא מלא. פתחו את הקישור האישי שקיבלתם בוואטסאפ.");
  let pre = {};
  try {
    pre = viewOf(await linkPeek(T));
  } catch (e) {
    return fatal(errText(e));
  }
  setInfo(pre.hours, pre.parking);
  const [f, ...l] = String(pre.name || "").trim().split(/\s+/);
  renderGate(pre.first || f || "", pre.last || l.join(" "));
}

function fatal(msg) {
  app.innerHTML = `<div class="card">${esc(msg)}</div>`;
}
function setTitle(name) {
  titleEl.innerHTML = name
    ? `שלום ${esc(name)} <span class="muted" style="font-size:15px;font-weight:500">· ${esc(INFO.unitName)}</span>`
    : esc(INFO.unitName);
}
function setInfo(hours, parking) {
  infoEl.innerHTML = `<span>🕘 שעות העבודה ${esc(hours || INFO.hours)}</span><span>🅿️ חניה ב${esc(parking || INFO.parking)}</span>`;
}

// ===== שלב 1: פרטים =====
function renderGate(first = "", last = "") {
  setTitle("");
  app.innerHTML = `
    <div class="card gate">
      <h2 style="margin-top:0">כניסה לשיבוץ</h2>
      <div class="row" style="align-items:flex-start;flex-wrap:nowrap">
        <div style="flex:1"><label for="gfirst">שם פרטי</label>
          <input id="gfirst" type="text" autocomplete="given-name" maxlength="30" value="${esc(first)}"></div>
        <div style="flex:1"><label for="glast">שם משפחה</label>
          <input id="glast" type="text" autocomplete="family-name" maxlength="30" value="${esc(last)}"></div>
      </div>
      <label for="gpn">מספר אישי</label>
      <input id="gpn" type="text" inputmode="numeric" autocomplete="off" maxlength="12" placeholder="7 ספרות">
      <label for="gphone">טלפון נייד</label>
      <input id="gphone" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" placeholder="050-0000000" style="direction:ltr;text-align:right">
      <button class="btn btn-primary btn-block" id="ggo" style="margin-top:16px">כניסה</button>
      <div class="secure">🔒 המידע מאובטח: החיבור מוצפן, והמספר האישי והטלפון נשמרים בנפרד ונגישים רק למנהלי המערכת המורשים.</div>
    </div>`;
  const go = document.getElementById("ggo");
  const val = (id) => document.getElementById(id).value.replace(/\s+/g, " ").trim();
  const submitGate = async () => {
    const m = { first: val("gfirst"), last: val("glast"), pn: normPn(val("gpn")), phone: intlPhone(val("gphone")) };
    if (!m.first) return toast("צריך שם פרטי");
    if (!m.last) return toast("צריך שם משפחה");
    if (m.pn.length < 5) return toast("צריך מספר אישי");
    if (!m.phone) return toast("צריך מספר טלפון נייד תקין");
    go.disabled = true;
    go.textContent = "נכנס…";
    try {
      view = await linkOpen(T, m);
      me = m;
      sel = new Set(view.days);
      mode = view.submittedAt && !view.reopened ? "review" : "edit";
      renderMain();
    } catch (e) {
      toast(errText(e), 5000);
      go.disabled = false;
      go.textContent = "כניסה";
    }
  };
  go.onclick = submitGate;
  document.getElementById("gphone").onkeydown = (e) => { if (e.key === "Enter") submitGate(); };
}

// ===== שלב 2: סימון ימים =====
function renderMain() {
  setTitle(me.first);
  setInfo(view.hours, view.parking);
  if (view.locked) return renderLocked();
  const sent = !!view.submittedAt;
  app.innerHTML = `
    <div class="row muted" style="margin:0 2px 8px">${esc(`${me.first} ${me.last}`)} · מ.א. ••••${esc(me.pn.slice(-3))}<span class="spacer"></span><a href="#" id="switch">יציאה</a></div>
    ${view.reopened ? `<div class="card soft">✏️ פתחנו לך את הימים לעריכה. אפשר לשנות ולשלוח פעם אחת. אחרי השליחה העריכה נסגרת.</div>`
      : ""}
    <div class="card">
      <div class="pick-title">באילו ימים את/ה מגיע/ה?</div>
      <div class="muted" id="hint"></div>
      <div id="cal"></div>
    </div>
    <div class="card">
      <label for="note" style="margin-top:0">הערות <span class="muted">(לא חובה)</span></label>
      <textarea id="note" maxlength="500" placeholder="משהו שחשוב שנדע">${esc(view.note || "")}</textarea>
    </div>
    <div class="sticky-submit" id="actions"></div>`;
  document.getElementById("switch").onclick = (e) => { e.preventDefault(); me = null; view = null; start(); };
  renderCalendar();
}

function renderCalendar() {
  const { from, to } = view.window;
  const editing = mode === "edit";
  document.getElementById("hint").textContent = editing
    ? "נוגעים ביום כדי לסמן ✓, נוגעים שוב כדי לבטל."
    : "🔒 הסימון נעול. לשינוי לוחצים עריכה.";
  document.getElementById("note").disabled = !editing;
  let html = "";
  for (let w = weekStart(from); w <= to; w = addDays(w, 7)) {
    const keys = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(w, i));
    const inWin = (k) => k >= from && k <= to;
    const workdays = keys.filter((k) => inWin(k) && !isWeekend(k));
    const allOn = workdays.length && workdays.every((k) => sel.has(k));
    html += `<div class="wk-block">
      <div class="wk-head"><span>שבוע ${dm(w)}–${dm(addDays(w, 6))}</span>
        ${editing && workdays.length ? `<button type="button" class="btn btn-small wk-all" data-week="${w}">${allOn ? "ניקוי השבוע" : "כל השבוע א׳–ה׳"}</button>` : ""}</div>
      <div class="wk-days">`;
    for (const k of keys) {
      if (!inWin(k)) { html += `<div class="dtile empty"></div>`; continue; }
      const on = sel.has(k);
      html += `<button type="button" class="dtile ${isWeekend(k) ? "weekend" : ""} ${on ? "on" : ""} ${editing ? "" : "locked"}" data-k="${k}" aria-pressed="${on}" ${editing ? "" : "disabled"} aria-label="${dayFull(k)} ${dm(k)}">
        <span class="dname">${dayShort(k)}</span><span class="dnum">${dm(k)}</span><span class="dcheck">${on ? "✓" : ""}</span></button>`;
    }
    html += `</div></div>`;
  }
  const host = document.getElementById("cal");
  host.classList.toggle("is-locked", !editing);
  host.innerHTML = html;
  if (editing) {
    host.querySelectorAll(".dtile[data-k]").forEach((b) => (b.onclick = () => {
      const k = b.dataset.k;
      if (sel.has(k)) sel.delete(k); else sel.add(k);
      renderCalendar();
    }));
    host.querySelectorAll("[data-week]").forEach((b) => (b.onclick = () => {
      const w = b.dataset.week;
      const ks = [0, 1, 2, 3, 4].map((i) => addDays(w, i)).filter((k) => k >= from && k <= to);
      const allOn = ks.every((k) => sel.has(k));
      for (const k of ks) { if (allOn) sel.delete(k); else sel.add(k); }
      renderCalendar();
    }));
  }
  renderActions();
}

function renderActions() {
  const host = document.getElementById("actions");
  const n = sel.size;
  if (mode === "edit") {
    host.innerHTML = `<button class="btn btn-primary btn-block" id="lock">אישור הסימון${n ? ` · ${n} ימים` : ""}</button>`;
    document.getElementById("lock").onclick = () => {
      const note = document.getElementById("note").value.trim();
      if (!n && !note) return toast("לא סומן אף יום. אם אין ימים, כתבו בהערות");
      mode = "review";
      renderCalendar();
      window.scrollTo?.({ top: 0, behavior: "smooth" });
    };
  } else {
    host.innerHTML = `<div class="row" style="flex-wrap:nowrap;gap:8px">
      <button class="btn" id="edit" style="flex:1">✏️ עריכה</button>
      <button class="btn btn-primary" id="send" style="flex:2">שליחה${n ? ` · ${n} ימים` : ""}</button></div>`;
    document.getElementById("edit").onclick = () => { mode = "edit"; renderCalendar(); };
    document.getElementById("send").onclick = send;
  }
}

async function send() {
  const btn = document.getElementById("send");
  btn.disabled = true;
  btn.textContent = "שולח…";
  try {
    view = await linkSave(T, me, [...sel], document.getElementById("note").value.trim());
    sel = new Set(view.days);
    mode = "review";
    renderMain();
    sentPopup();
  } catch (e) {
    toast(errText(e), 5000);
    btn.disabled = false;
    renderActions();
  }
}

function sentPopup() {
  const days = view.days;
  const bg = el(`<div class="modal-bg"><div class="modal sent-pop">
    <div class="done-icon">✓</div>
    <h2>הנתונים נשלחו</h2>
    ${days.length ? `<p>${days.length} ימים:</p><div class="daylist">${days.map((k) => `<div>יום ${esc(dayNameOf(k))} ${esc(fmtDate(k))}</div>`).join("")}</div>` : "<p>לא סומנו ימים</p>"}
    <p class="muted">אחרי האישור תקבל/י הודעת זימון בוואטסאפ.</p>
    <button class="btn btn-primary btn-block" id="closePop">סגירה</button></div></div>`);
  document.body.appendChild(bg);
  bg.querySelector("#closePop").onclick = () => bg.remove();
  bg.onclick = (e) => { if (e.target === bg) bg.remove(); };
}

// אחרי שהמפקד אישר: רק תצוגה
function renderLocked() {
  const lines = [
    view.approved && !view.pending ? "✓ השיבוץ אושר" : view.submittedAt ? "✓ הימים שלך נשלחו" : "הרישום סגור לעריכה",
    view.hrOk ? "✓ כוח אדם אישרו" : "",
    view.arrival ? "✓ אישרת הגעה" : "",
  ].filter(Boolean);
  app.innerHTML = `
    <div class="row muted" style="margin:0 2px 8px">${esc(`${me.first} ${me.last}`)}<span class="spacer"></span><a href="#" id="switch">יציאה</a></div>
    <div class="card done">
      <div class="done-icon">✓</div>
      <h2>${esc(lines[0])}</h2>
      ${lines.slice(1).map((l) => `<div>${esc(l)}</div>`).join("")}
    </div>
    <div class="card"><b>הימים שלך</b>
      ${view.days.length ? `<ul class="daylist">${view.days.map((k) => `<li><span>יום ${dayFull(k)}</span><b>${dm(k)}</b></li>`).join("")}</ul>` : `<p class="muted">לא סומנו ימים.</p>`}
      <div class="muted">🕘 ${esc(view.hours)} · 🅿️ חניה ב${esc(view.parking)}</div></div>
    <div class="card soft">לשינוי הימים המפקד ישלח לך קישור לעריכה.</div>`;
  document.getElementById("switch").onclick = (e) => { e.preventDefault(); me = null; view = null; start(); };
}
