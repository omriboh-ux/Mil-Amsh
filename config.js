// ===== הגדרות האתר =====
// את החלק הראשון ממלא סקריפט ההעלאה לבד (npm run deploy, או קובץ ההפעלה). אין צורך לגעת בו.

// 1) ההגדרות של אפליקציית הרשת ב־Firebase (ממולא אוטומטית בהעלאה)
export const firebaseConfig = {
  apiKey: "PASTE_API_KEY",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "PASTE_SENDER_ID",
  appId: "PASTE_APP_ID",
};

// 2) מי נכנס לדף הניהול: הבעלים (המייל שמחובר בהעלאה), ומי שהבעלים מוסיפים בלשונית "הרשאות".
//    המייל של הבעלים לא נשמר כאן, רק בכללי האבטחה שעולים לשרת.

// 3) טווח התאריכים של הלוח (שנה-חודש-יום)
export const SCHEDULE = {
  start: "2026-12-14",
  end: "2027-01-31",
};

// 4) מידע שמוצג לעובדים ונכנס להודעות השבועיות
export const INFO = {
  unitName: "שיבוץ מילואים",
  hours: "09:00–17:00",
  parking: "חניית הכורכר",
  // טלפון של משאבי אנוש (לא חובה). אם ממלאים, כפתור הוואטסאפ של הודעת משא"ן נפתח ישר אליהם
  hrPhone: "",
};

// 5) ברירת מחדל לצוותים, תקן יומי ורמות. אחרי ההעלאה עורכים אותם בדף הניהול (לשונית "צוותים ורמות").
//    required = כמה אנשים צריך מהצוות בכל יום עבודה (ראשון עד חמישי)
export const DEFAULT_TEAMS = [
  { name: "מפקדה", color: "#334155", required: 0 },
  { name: "טלסים", color: "#d97706", required: 2 },
  { name: "מתעדפים", color: "#7c3aed", required: 1 },
  { name: "טכמניות", color: "#2563eb", required: 1 },
  { name: "העתקות/מדיות/טקטי", color: "#16a34a", required: 1 },
];
export const DEFAULT_LEVELS = [
  { name: "L3", desc: "בכיר" },
  { name: "L2", desc: "בוגר" },
  { name: "L1", desc: "מתחיל" },
];
export const SERVICE_TYPES = ["מילואים", "סדיר", "קבע"];
