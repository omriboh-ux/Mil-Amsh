// הדף של כוח אדם (/c/{מפתח}): העובדים וימי המילואים של כל אחד (יום־יום), וכפתור "קיבלתי".
// האישור נרשם רק בלחיצה, כך שתצוגה מקדימה של הקישור בוואטסאפ לא מאשרת לבד.
import { doc, getDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { db, configMissing, esc, fmtTime } from "./common.js";
import { fmtDate, dayNameOf, daysBetween } from "./templates.js";

const app = document.getElementById("app");
const key = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() || "");
const bad = () => { app.innerHTML = `<div class="card"><h2 style="margin-top:0">הקישור לא תקין</h2></div>`; };

async function show() {
  if (configMissing || !/^[A-Za-z0-9_-]{20,40}$/.test(key)) return bad();
  let s;
  try {
    s = await getDoc(doc(db, "hrLinks", key));
  } catch (e) {
    console.warn(e);
    return bad();
  }
  if (!s.exists()) return bad();
  const d = s.data();
  // כל יום בשורה משלו, בלי טווחים
  const dayList = (it) => (Array.isArray(it.days) && it.days.length ? it.days : daysBetween(it.open, it.close))
    .map((k) => `<div>יום ${esc(dayNameOf(k))} ${esc(fmtDate(k))}</div>`).join("");
  const rows = (d.items || []).map((it) => `<tr><td style="vertical-align:top">${esc(it.name)}</td><td style="vertical-align:top">${esc(it.personalNumber || "")}</td><td class="daylist">${dayList(it)}</td></tr>`).join("");
  const table = `<table class="staff"><thead><tr><th style="text-align:right">שם</th><th>מ.א.</th><th>ימי מילואים</th></tr></thead><tbody>${rows}</tbody></table>`;
  if (d.status === "confirmed") {
    app.innerHTML = `<div class="card done"><div class="done-icon">✓</div><h2>תודה, הקבלה אושרה</h2>
      <div class="muted">${esc(fmtTime(d.confirmedAt))}</div></div><div class="card" style="overflow:auto">${table}</div>`;
    return;
  }
  app.innerHTML = `<div class="card"><h2 style="margin-top:0">בקשה לזימון למילואים</h2>
    <div class="muted">${Number(d.count) || (d.items || []).length} עובדים${d.signature ? ` · ${esc(d.signature)}` : ""}</div></div>
    <div class="card" style="overflow:auto">${table}</div>
    <button class="btn btn-primary btn-block" id="ok">✓ קיבלתי, אישור קבלה</button>`;
  const b = document.getElementById("ok");
  b.onclick = async () => {
    b.disabled = true;
    b.textContent = "שולח…";
    try {
      await updateDoc(doc(db, "hrLinks", key), { status: "confirmed", confirmedAt: serverTimestamp() });
    } catch (e) {
      console.warn(e);
    }
    show();
  };
}
show();
