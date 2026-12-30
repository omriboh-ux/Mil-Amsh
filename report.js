// דוח שבועי לקריאה בלבד: תמונת מצב שנוצרה בדף הניהול (בלי מספר אישי וטלפון)
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { db, configMissing, STATUSES, dayFull, dm, esc, fmtTime } from "./common.js";

const app = document.getElementById("app");
const id = new URLSearchParams(location.search).get("id") || "";

async function start() {
  if (configMissing || !/^[A-Za-z0-9]{10,40}$/.test(id)) {
    app.innerHTML = `<div class="card">הקישור לא תקין.</div>`;
    return;
  }
  let r;
  try {
    const snap = await getDoc(doc(db, "reports", id));
    r = snap.exists() ? snap.data() : null;
  } catch (e) {
    console.error(e);
  }
  if (!r) {
    app.innerHTML = `<div class="card">הדוח לא נמצא.</div>`;
    return;
  }
  document.title = r.title;
  document.getElementById("title").textContent = r.title;
  document.getElementById("info").innerHTML =
    `<span>🕘 ${esc(r.hours)}</span><span>🅿️ ${esc(r.parking)}</span><span class="muted">עודכן ${esc(fmtTime(r.createdAt))}</span>
     <button class="btn btn-small noprint" onclick="print()">הדפסה</button>`;
  app.innerHTML = r.days.map((d) => {
    const total = d.teams.reduce((n, t) => n + t.people.filter((p) => STATUSES[p.s]?.confirmed).length, 0);
    return `<div class="card rday"><div class="bday-h"><span>יום ${dayFull(d.key)} ${dm(d.key)}</span><span>${total} מגיעים</span></div>
      ${d.teams.map((t) => {
        const conf = t.people.filter((p) => STATUSES[p.s]?.confirmed).length;
        const short = t.required && conf < t.required;
        return `<div class="rteam" style="border-inline-start:4px solid ${esc(t.color)}">
          <div class="rteam-h"><b>${esc(t.name)}</b>${t.required ? `<span class="${short ? "flag-req" : "muted"}">${conf}/${t.required}</span>` : ""}</div>
          <div>${t.people.map((p) => `<span class="chip ${STATUSES[p.s]?.confirmed ? "" : "st-maybe"}">${esc(p.name)}${p.s !== "come" ? ` · ${esc(STATUSES[p.s]?.short || "")}` : ""}${p.ok ? " ✓" : ""}</span>`).join("") || `<span class="muted">אין</span>`}</div>
        </div>`;
      }).join("") || `<div class="muted">אין שיבוצים</div>`}</div>`;
  }).join("") || `<div class="card">אין שיבוצים בשבוע הזה.</div>`;
}
start();
