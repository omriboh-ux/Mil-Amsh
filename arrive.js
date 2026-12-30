// אישור הגעה של עובד (/a/{מזהה}), מהקישור בזימון הסופי. נרשם רק בלחיצה על הכפתור.
import { doc, getDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { db, configMissing, esc } from "./common.js";
import { fmtDate, dayNameOf } from "./templates.js";

const app = document.getElementById("app");
const t = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() || "");
const card = (html) => { app.innerHTML = `<div class="card">${html}</div>`; };

async function show() {
  if (configMissing || !/^[A-Za-z0-9_-]{20,40}$/.test(t)) return card(`<h2 style="margin-top:0">הקישור לא תקין</h2>`);
  let s;
  try {
    s = await getDoc(doc(db, "arrivals", t));
  } catch (e) {
    console.warn(e);
    return card(`<h2 style="margin-top:0">הקישור לא תקין</h2>`);
  }
  if (!s.exists()) return card(`<h2 style="margin-top:0">הקישור לא תקין</h2>`);
  const a = s.data();
  if (!a.active) return card(`<h2 style="margin-top:0">הזימון הזה עודכן</h2><p class="muted">נשלחה או תישלח אליך הודעה חדשה עם התאריכים המעודכנים.</p>`);
  const list = Array.isArray(a.days) && a.days.length
    ? `<div class="daylist" style="font-size:18px;font-weight:700;margin:6px 0">${a.days.map((k) => `<div>יום ${esc(dayNameOf(k))} ${esc(fmtDate(k))}</div>`).join("")}</div>`
    : `<b>${esc(a.daysText)}</b>`;
  const info = `<p style="font-size:18px;line-height:1.6">${esc(a.first)}, את/ה מזומן/ת למילואים בימים:</p>${list}<p style="font-size:16px;line-height:1.6">בין השעות ${esc(a.hours)}.<br>חניה ב${esc(a.parking)}.</p>`;
  if (a.arrivalAt) {
    app.innerHTML = `<div class="card done"><div class="done-icon">✓</div><h2>תודה, ההגעה אושרה</h2>${info}</div>`;
    return;
  }
  app.innerHTML = `<div class="card"><h2 style="margin-top:0">אישור הגעה למילואים</h2>${info}</div>
    <button class="btn btn-primary btn-block" id="ok">✓ מאשר/ת הגעה</button>`;
  const b = document.getElementById("ok");
  b.onclick = async () => {
    b.disabled = true;
    b.textContent = "שולח…";
    try {
      await updateDoc(doc(db, "arrivals", t), { arrivalAt: serverTimestamp() });
    } catch (e) {
      console.warn(e);
    }
    show();
  };
}
show();
