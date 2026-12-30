// מיון רשימת העובדים בדף כוח אדם ובתמונת המצב. רק תצוגה: לא משנה שום נתון.

export const SORTS = {
  team: "לפי צוות (ברירת מחדל)",
  filledFirst: "מילאו בעצמם קודם",
  notFilledFirst: "טרם מילאו קודם",
  needsFirst: "מחכים לאישור שלי קודם",
  recent: "עודכנו לאחרונה קודם",
  daysDesc: "הכי הרבה ימים קודם",
  daysAsc: "הכי מעט ימים קודם",
  level: "לפי רמה",
  name: "לפי שם (א–ת)",
  missingFirst: "חסר טלפון או מ.א. קודם",
};

// items: הרשימה בסדר הבסיס (לפי צוות). info(item) מחזיר:
// { filled, updatedMs, days, name, levelRank, needs, missing, regular }
// regularLast: סדירים בסוף הרשימה, בכל מיון. מיון יציב: שוויון נשאר בסדר הבסיס.
export function sortList(items, { key = "team", regularLast = false, info }) {
  const rows = items.map((item, i) => ({ item, i, x: info(item) }));
  const by = {
    team: () => 0,
    filledFirst: (a, b) => b.filled - a.filled,
    notFilledFirst: (a, b) => a.filled - b.filled,
    needsFirst: (a, b) => b.needs - a.needs,
    recent: (a, b) => (b.updatedMs || 0) - (a.updatedMs || 0),
    daysDesc: (a, b) => b.days - a.days,
    daysAsc: (a, b) => a.days - b.days,
    level: (a, b) => a.levelRank - b.levelRank,
    name: (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "he"),
    missingFirst: (a, b) => b.missing - a.missing,
  };
  const cmp = by[key] || by.team;
  rows.sort((a, b) =>
    (regularLast ? a.x.regular - b.x.regular : 0) ||
    cmp(a.x, b.x) ||
    a.i - b.i);
  return rows.map((r) => r.item);
}

// הבחירה נשמרת בדפדפן הזה בלבד, לכל דף בנפרד
const KEY = "miluim.sort.v1";
export function loadSort(page) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || "{}");
    const p = all[page] || {};
    return { key: SORTS[p.key] ? p.key : "team", regularLast: !!p.regularLast };
  } catch {
    return { key: "team", regularLast: false };
  }
}
export function saveSort(page, pref) {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || "{}");
    all[page] = { key: pref.key, regularLast: !!pref.regularLast };
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // דפדפן בלי אחסון: המיון עובד, רק לא נשמר
  }
}

// השדות של ה־select ותיבת "סדירים בסוף"
export function sortControls(id, pref, { admin = false } = {}) {
  const keys = Object.keys(SORTS).filter((k) => admin || (k !== "needsFirst" && k !== "missingFirst"));
  return `<label class="sortbox">מיון:
    <select id="${id}">${keys.map((k) => `<option value="${k}" ${pref.key === k ? "selected" : ""}>${SORTS[k]}</option>`).join("")}</select></label>
    <label class="sortbox"><input type="checkbox" id="${id}Reg" ${pref.regularLast ? "checked" : ""}> סדירים בסוף</label>`;
}
