// פונקציות עזר לסקריפט ההעלאה (scripts/deploy.mjs). בלי גישה לרשת, כדי שאפשר לבדוק אותן לבד.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const LOCAL_RULES = "firestore.local.rules";
export const LOCAL_CONFIG = "firebase.local.json";

const EMAIL_RE = /^[^@\s'"\\]+@[^@\s'"\\]+\.[^@\s'"\\]+$/;
export const cleanEmail = (e) => String(e || "").trim().toLowerCase();
export const validEmail = (e) => EMAIL_RE.test(cleanEmail(e));

// כללי האבטחה עם מייל הבעלים במקום הדוגמה, בין שני הסימנים
export function ownerRules(rulesText, emails) {
  const list = [...new Set(emails.map(cleanEmail))];
  if (!list.length || !list.every(validEmail)) throw new Error("מייל בעלים לא תקין");
  const re = /(\/\/ OWNER_EMAILS_START[^\n]*\n\s*&& myEmail\(\) in )\[[^\]]*\](;\s*\n\s*\/\/ OWNER_EMAILS_END)/;
  if (!re.test(rulesText)) throw new Error("לא נמצא המקום של מייל הבעלים בקובץ firestore.rules");
  return rulesText.replace(re, (_, a, b) => `${a}[${list.map((e) => `'${e}'`).join(", ")}]${b}`);
}

// config.js עם ההגדרות של אפליקציית הרשת
export function webConfigJs(configText, sdk) {
  const keys = ["apiKey", "authDomain", "projectId", "storageBucket", "messagingSenderId", "appId"];
  for (const k of ["apiKey", "authDomain", "projectId", "appId"]) {
    if (!sdk?.[k] || !/^[A-Za-z0-9._:\-]+$/.test(String(sdk[k]))) throw new Error(`חסר ${k} בהגדרות האפליקציה`);
  }
  const block = `export const firebaseConfig = {\n${keys.filter((k) => sdk[k]).map((k) => `  ${k}: ${JSON.stringify(String(sdk[k]))},`).join("\n")}\n};`;
  const re = /export const firebaseConfig = \{[\s\S]*?\n\};/;
  if (!re.test(configText)) throw new Error("לא נמצא firebaseConfig בקובץ config.js");
  return configText.replace(re, block);
}

// firebase.json להעלאה: כללים עם מייל הבעלים, והפעלת כניסה עם Google
export function localFirebaseJson(base, ownerEmail, { withAuth = true } = {}) {
  const c = JSON.parse(JSON.stringify(base));
  c.firestore = { ...c.firestore, rules: LOCAL_RULES };
  delete c.emulators;
  if (withAuth) c.auth = { providers: { googleSignIn: { supportEmail: cleanEmail(ownerEmail) } } };
  else delete c.auth;
  return c;
}

export function newProjectId() {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `miluim-${[...bytes].map((b) => abc[b % abc.length]).join("")}`;
}
export const validProjectId = (id) => /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(String(id || ""));

export function readProjectId() {
  try {
    const id = JSON.parse(fs.readFileSync(path.join(ROOT, ".firebaserc"), "utf8")).projects?.default;
    return validProjectId(id) ? id : "";
  } catch {
    return "";
  }
}
// The firebase CLI refuses to run at all (even "login") when .firebaserc names an invalid project,
// such as the placeholder that older downloads had. Drop such an entry before running anything.
export function cleanRc() {
  const file = path.join(ROOT, ".firebaserc");
  if (!fs.existsSync(file)) return false;
  let id;
  try {
    id = JSON.parse(fs.readFileSync(file, "utf8")).projects?.default;
  } catch {
    id = null;
  }
  if (id === undefined || validProjectId(id)) return false;
  fs.writeFileSync(file, `${JSON.stringify({ projects: {} }, null, 2)}\n`);
  return true;
}
export function saveProjectId(id) {
  fs.writeFileSync(path.join(ROOT, ".firebaserc"), `${JSON.stringify({ projects: { default: id } }, null, 2)}\n`);
}

// הפלט של פקודת firebase עם --json
export function parseCliJson(stdout) {
  const s = String(stdout || "");
  try { return JSON.parse(s); } catch { /* ממשיכים */ }
  const i = s.search(/^\{/m);
  if (i >= 0) { try { return JSON.parse(s.slice(i)); } catch { /* ממשיכים */ } }
  return null;
}

// נתוני הפתיחה נשמרים במסמך config/seed. דף הניהול טוען אותם פעם אחת, בכניסה הראשונה של הבעלים.
// request(method, docPath, body, query) מחזיר { status }
export async function writeSeed({ projectId, seedJson, request }) {
  const docPath = `projects/${projectId}/databases/(default)/documents/config/seed`;
  const got = await request("GET", docPath);
  if (got.status === 200) return "exists";
  if (got.status !== 404) throw new Error(`reading config/seed failed (${got.status})`);
  const body = { fields: { json: { stringValue: seedJson }, createdAt: { timestampValue: new Date().toISOString() } } };
  const put = await request("PATCH", docPath, body, { "currentDocument.exists": "false" });
  if (put.status !== 200) throw new Error(`writing config/seed failed (${put.status})`);
  return "written";
}
