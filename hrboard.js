// דף אישור הזימונים לכוח אדם (/h/{מפתח}). נפתח מהוואטסאפ, בטלפון.
// לכל חייל: שם, מספר אישי, וכל הימים שסימן שהוא מגיע. לוחצים על תאריך כדי לאשר אותו (נצבע בירוק), לחיצה נוספת מבטלת.
// אפשר גם לאשר את כל הימים של חייל, או את כל הימים בדף עד תאריך מסוים (אישור גורף).
// האישור נרשם רק בלחיצה, כך שתצוגה מקדימה של הקישור בוואטסאפ לא מאשרת לבד.
import { doc, onSnapshot, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import { db, configMissing, esc, copyText } from "./common.js";
import { fmtShort, dayNameOf } from "./templates.js";
import { itemState, itemView, boardProgress, isDone } from "./board.js";

const app = document.getElementById("app");
const key = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() || "");
const bad = () => { app.innerHTML = `<div class="card"><h2 style="margin-top:0">הקישור לא תקין</h2><p class="muted">בקשו מהמפקד קישור חדש.</p></div>`; };
const SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const dayShort = (k) => SHORT[new Date(`${k}T00:00:00Z`).getUTCDay()];
let board = null;
const busy = new Set(); // "חייל|יום" שעוד נשמרים
const failed = new Set(); // חיילים שהשמירה שלהם נכשלה
const openDone = { v: false };
let bulkTo = "";
let bulkBusy = false;

// תאריך לחיץ. ok = אושר (ירוק), wait = לחצו לאישור, gone = ירד (לחיצה = ראיתי)
function chip(id, k, kind, isNew) {
  const b = busy.has(`${id}|${k}`);
  const note = kind === "ok" ? "✓" : kind === "gone" ? "ירד" : isNew ? "חדש" : "";
  const label = kind === "ok" ? "מאושר. לחיצה מבטלת" : kind === "gone" ? "היום ירד. לחיצה מסמנת שראיתם" : "לחצו לאישור היום";
  return `<button type="button" class="hchip ${kind === "wait" ? `wait${isNew ? " new" : ""}` : kind}${b ? " busy" : ""}" data-day="${esc(k)}" data-id="${esc(id)}" data-kind="${kind}" title="יום ${esc(dayNameOf(k))} · ${label}" aria-label="יום ${esc(dayNameOf(k))} ${esc(fmtShort(k))}: ${label}" ${b ? "disabled" : ""}>
    <b>${dayShort(k)}</b> ${esc(fmtShort(k))}${note ? ` <i>${note}</i>` : ""}</button>`;
}

function card(it) {
  const st = itemState(it, board.acks);
  const v = itemView(it, board.acks);
  const done = isDone(st);
  const all = [...new Set([...it.days, ...v.gone])].sort();
  const anyOk = v.ok.length > 0 || v.gone.length > 0;
  const btn = st === "cancel" ? "✓ ראיתי, הזימון בוטל" : st === "changed" ? "✓ אישרתי את השינוי"
    : v.wait.length > 1 ? `✓ אישור כל הימים של ${esc(it.name.split(/\s+/)[0] || "")} (${v.wait.length})` : v.wait.length ? "✓ אישור היום" : "";
  return `<div class="hcard ${done ? "done" : ""} st-${st}" data-h="${esc(it.id)}">
    <div class="hrow">
      <div class="hname">${esc(it.name)}</div>
      ${done ? `<div class="hok" aria-label="אושר">✓</div>` : `<div class="hnum">${v.ok.length}/${it.days.length}</div>`}
    </div>
    ${st === "cancel" ? `<div class="hflag bad">✖ הזימון בוטל, כל הימים ירדו</div>` : st === "changed" ? `<div class="hflag">🔄 ימים ירדו אחרי שאישרתם (מחוקים)</div>` : ""}
    <div class="hpn">מ.א. <b>${esc(it.pn || "—")}</b>${it.pn ? ` <button class="hcopy" data-copy="${esc(it.pn)}">העתקה</button>` : ""}</div>
    <div class="hdays">${all.map((k) => chip(it.id, k, v.gone.includes(k) ? "gone" : v.ok.includes(k) ? "ok" : "wait", anyOk)).join("")}</div>
    ${done ? `<div class="hwhen">${st === "cancelOk" ? "הביטול נראה" : "כל הימים אושרו"}</div>`
      : btn ? `<button class="btn btn-block hbtn" data-ok="${esc(it.id)}">${btn}</button>` : ""}
    ${failed.has(it.id) ? `<div class="flag-req">לא נשמר. בדקו את החיבור ונסו שוב.</div>` : ""}
  </div>`;
}

function render() {
  const p = boardProgress(board);
  const items = [...(board.items || [])].sort((a, b) => a.name.localeCompare(b.name, "he"));
  const todo = items.filter((it) => !isDone(itemState(it, board.acks)));
  const done = items.filter((it) => isDone(itemState(it, board.acks)));
  const pct = p.days ? Math.round((p.daysOk / p.days) * 100) : 0;
  if (!bulkTo || bulkTo < board.from || bulkTo > board.to) bulkTo = board.to;
  const waitDays = (to) => items.reduce((a, it) => a + itemView(it, board.acks).wait.filter((k) => k <= to).length, 0);
  app.innerHTML = `
    <div class="htop">
      <h1>אישור זימוני מילואים</h1>
      <div>${esc(dayShort(board.from))} ${esc(fmtShort(board.from))} עד ${esc(dayShort(board.to))} ${esc(fmtShort(board.to))}${board.signature ? ` · ${esc(board.signature)}` : ""}</div>
      <div class="hbar"><span style="width:${pct}%"></span></div>
      <div class="hcount">${p.total ? `${p.daysOk} מתוך ${p.days} ימים אושרו · ${p.done} מתוך ${p.total} חיילים` : "אין חיילים בטווח הזה"}</div>
    </div>
    ${p.total && !todo.length ? `<div class="card done"><div class="done-icon">✓</div><h2>הכל אושר, תודה!</h2><div class="muted">אם יהיה שינוי, הוא יופיע כאן.</div></div>` : ""}
    ${todo.length ? `<div class="hhow">👆 <b>לוחצים על כל תאריך כדי לאשר אותו.</b> תאריך שאושר נצבע בירוק עם ✓. לחיצה נוספת מבטלת.</div>
      <div class="hbulk">
        <div class="hbulk-t">אישור גורף</div>
        <label for="hbto">כל הימים שמחכים לאישור, עד</label>
        <input id="hbto" type="date" min="${esc(board.from)}" max="${esc(board.to)}" value="${esc(bulkTo)}">
        <button class="btn btn-block" id="hball" ${waitDays(bulkTo) && !bulkBusy ? "" : "disabled"}>${bulkBusy ? "שומר…" : `✓ אישור ${waitDays(bulkTo)} ימים עד ${esc(dayShort(bulkTo))} ${esc(fmtShort(bulkTo))}`}</button>
      </div>
      <div class="hsec">לאישור (${todo.length})</div>${todo.map(card).join("")}
      <div class="muted hhint">אחרי האישור יישלחו לחייל אישור הזימון והוראות הגעה לפי הימים והשעות שנקבעו.</div>` : ""}
    ${done.length ? `<details class="hdone" ${openDone.v || !todo.length ? "open" : ""}><summary>אושרו (${done.length})</summary>${done.map(card).join("")}</details>` : ""}`;
  app.querySelectorAll("[data-day]").forEach((b) => (b.onclick = () => tapDay(b.dataset.id, b.dataset.day, b.dataset.kind)));
  app.querySelectorAll("[data-ok]").forEach((b) => (b.onclick = () => approveAll(b.dataset.ok)));
  app.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => { await copyText(b.dataset.copy); b.textContent = "הועתק ✓"; }));
  const to = app.querySelector("#hbto");
  if (to) to.onchange = () => { bulkTo = to.value || board.to; render(); };
  const all = app.querySelector("#hball");
  if (all) all.onclick = () => bulk();
  const d = app.querySelector(".hdone");
  if (d) d.ontoggle = () => { openDone.v = d.open; };
}

// שמירה: ימים של חייל אחד בכתיבה אחת. ok=true מאשר, ok=false מבטל (או מסמן שראו יום שירד)
async function save(id, days) {
  const upd = { lastAck: { id, at: serverTimestamp() } };
  for (const [k, ok] of days) upd[`acks.${id}.d.${k}`] = { ok, at: serverTimestamp() };
  for (const [k] of days) busy.add(`${id}|${k}`);
  failed.delete(id);
  render();
  try {
    await updateDoc(doc(db, "hrBoards", key), upd);
  } catch (e) {
    console.warn(e);
    failed.add(id);
  }
  for (const [k] of days) busy.delete(`${id}|${k}`);
  if (board) render();
}
function tapDay(id, k, kind) {
  if (busy.has(`${id}|${k}`)) return;
  return save(id, [[k, kind === "wait"]]);
}
function approveAll(id) {
  const it = (board.items || []).find((x) => x.id === id);
  if (!it) return;
  const v = itemView(it, board.acks);
  return save(id, [...v.wait.map((k) => [k, true]), ...v.gone.map((k) => [k, false])]);
}
async function bulk() {
  const items = board.items || [];
  const todo = items.map((it) => [it.id, itemView(it, board.acks).wait.filter((k) => k <= bulkTo)]).filter(([, ks]) => ks.length);
  const n = todo.reduce((a, [, ks]) => a + ks.length, 0);
  if (!n || !confirm(`לאשר ${n} ימים של ${todo.length} חיילים, עד ${dayShort(bulkTo)} ${fmtShort(bulkTo)}?`)) return;
  bulkBusy = true;
  render();
  for (const [id, ks] of todo) await save(id, ks.map((k) => [k, true]));
  bulkBusy = false;
  if (board) render();
}

function start() {
  if (configMissing || !/^[A-Za-z0-9_-]{20,40}$/.test(key) || !db) return bad();
  onSnapshot(doc(db, "hrBoards", key), (s) => {
    if (!s.exists()) return bad();
    board = s.data();
    render();
  }, (e) => { console.warn(e); bad(); });
}
start();
