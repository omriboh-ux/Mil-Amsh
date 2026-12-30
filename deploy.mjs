// Miluim scheduler: one-step setup and upload to Firebase, free Spark plan (no credit card, no billing).
// Run it with the start file (start-windows.cmd / start-mac.command) or with: npm run deploy
//
// What it does, in order:
//  1. installs what it needs (once)
//  2. opens your browser to sign in to Google (firebase login), once
//  3. creates a free Firebase project for you, or reuses the one it created before
//  4. creates the database (Firestore) and the web app
//  5. writes your sign-in email into the security rules as the owner (only on your computer)
//  6. uploads the site and the rules, and turns on "Sign in with Google"
//  7. saves the starting list of 33 people, which the admin page loads on your first sign-in
//  8. prints the admin page link, and saves it in MY-LINKS.txt
// It never enables billing and never asks for a card. Running it again only updates the site.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as L from "./lib.mjs";

const ROOT = L.ROOT;
const LOCATION = process.env.MILUIM_LOCATION || "me-west1"; // Tel Aviv
const FB_BIN = path.join(ROOT, "node_modules", "firebase-tools", "lib", "bin", "firebase.js");

const say = (s = "") => console.log(s);
const step = (n, s) => say(`\n\x1b[1m[${n}/8] ${s}\x1b[0m`);
const ok = (s) => say(`  \x1b[32m✓\x1b[0m ${s}`);
const warn = (s) => say(`  \x1b[33m!\x1b[0m ${s}`);
function stop(lines) {
  say("");
  for (const l of [].concat(lines)) say(`\x1b[31m${l}\x1b[0m`);
  say("\nNothing was charged. Fix the step above and run the start file again; it continues from where it stopped.");
  process.exit(1);
}

// Runs a firebase command. json: returns the parsed --json result; otherwise shows its output as it runs.
// outside: runs it from an empty folder, so no project file can get in its way (used for login).
function fb(args, { json = false, quiet = false, outside = false } = {}) {
  const cwd = outside ? fs.mkdtempSync(path.join(os.tmpdir(), "miluim-")) : ROOT;
  const r = spawnSync(process.execPath, [FB_BIN, ...args, ...(json ? ["--json"] : [])], {
    cwd, encoding: "utf8", stdio: json || quiet ? ["inherit", "pipe", "pipe"] : "inherit", env: { ...process.env },
  });
  const out = `${r.stdout || ""}\n${r.stderr || ""}`;
  if (json) {
    const j = L.parseCliJson(r.stdout);
    return { ok: r.status === 0 && j?.status === "success", result: j?.result, error: j?.error || out, out };
  }
  return { ok: r.status === 0, out };
}

L.cleanRc(); // an old placeholder project id in .firebaserc stops every firebase command

// ---------- 0. Node ----------
const major = Number(process.versions.node.split(".")[0]);
if (major < 20) stop(`Node.js ${process.versions.node} is too old. Install the LTS version from https://nodejs.org and run again.`);

// ---------- 1. tools ----------
step(1, "Installing the tools (first time only, about a minute)");
if (!fs.existsSync(FB_BIN)) {
  const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], {
    cwd: ROOT, stdio: "inherit", shell: process.platform === "win32",
  });
  if (r.status !== 0 || !fs.existsSync(FB_BIN)) stop("npm install failed. Check the internet connection and run again.");
}
ok("tools ready");
const require = createRequire(path.join(ROOT, "package.json"));
const fbAuth = require("firebase-tools/lib/auth.js");
const { requireAuth } = require("firebase-tools/lib/requireAuth.js");
const { Client } = require("firebase-tools/lib/apiv2.js");
const apis = require("firebase-tools/lib/ensureApiEnabled.js");

// ---------- 2. sign in ----------
step(2, "Signing in to Google");
let acct = fbAuth.getGlobalDefaultAccount();
if (!acct) {
  say("  A browser window opens. Choose YOUR Google account and allow Firebase CLI.");
  say("  (If it asks about sending usage info to Google, answer as you like.)");
  fb(["login"], { outside: true });
  acct = fbAuth.getGlobalDefaultAccount();
  if (!acct) stop("Sign-in did not finish. Run the start file again and complete the sign-in in the browser.");
}
const owner = L.cleanEmail(acct.user?.email);
if (!L.validEmail(owner)) stop("Could not read the email of the signed-in account. Run: npx firebase logout, then run again.");
await requireAuth({ user: acct.user, tokens: acct.tokens });
ok(`signed in as ${owner}. This account is the owner of the admin page.`);

// ---------- 3. project ----------
// Order: the project saved by an earlier run, then a Firebase project named "miluim" that you made yourself in the
// console, then a Cloud project an earlier run left without Firebase. A new project is made only when none exists,
// and at most once: after that the script stops with clear steps instead of making another.
step(3, "Creating your free Firebase project (or using the existing one)");
const mine = fb(["projects:list"], { json: true });
const fbProjects = mine.result || [];
const ids = new Set(fbProjects.map((p) => p.projectId));
const isMiluim = (p) => /miluim|מילואים/i.test(`${p.projectId} ${p.displayName || ""}`);
let projectId = L.readProjectId();
if (!(projectId && ids.has(projectId))) {
  const named = fbProjects.filter(isMiluim);
  // more than one: take the one that already has the database (the live site), so a fresh download updates it
  const live = named.length > 1 ? named.find((p) => fb(["firestore:databases:get", "(default)", "--project", p.projectId], { json: true }).ok) : null;
  if (named.length) {
    projectId = (live || named[0]).projectId;
    ok(`found your Firebase project ${projectId}`);
  }
}
if (projectId && ids.has(projectId)) {
  L.saveProjectId(projectId);
  ok(`using project ${projectId}`);
} else {
  if (!projectId) projectId = await leftoverProject(ids);
  if (projectId) {
    L.saveProjectId(projectId);
    if (!(await addFirebase(projectId))) stop(manualSteps(projectId));
  } else {
    projectId = L.newProjectId();
    L.saveProjectId(projectId); // saved first: a rerun continues with this project and never makes a second one
    const c = fb(["projects:create", projectId, "-n", "Miluim Scheduler", "--non-interactive"], { quiet: true });
    if (c.ok) ok(`created project ${projectId} (free Spark plan)`);
    else if (/Adding Firebase/i.test(c.out)) {
      warn("the Google Cloud project was created; now adding Firebase to it");
      if (!(await addFirebase(projectId))) stop(manualSteps(projectId));
    } else {
      if (/quota|limit/i.test(c.out)) stop(["Google did not allow a new project on this account (project limit).", c.out.trim().slice(-600)]);
      if (/Terms of Service/i.test(c.out + debugLog())) stop(tosText());
      stop(["Creating the project failed:", c.out.trim().slice(-800)]);
    }
  }
}
// A Cloud project an earlier run made ("Miluim Scheduler") that did not get Firebase yet.
async function leftoverProject(firebaseIds) {
  try {
    const crm = new Client({ urlPrefix: "https://cloudresourcemanager.googleapis.com", apiVersion: "v1", auth: true });
    const r = await crm.get("/projects", { queryParams: { filter: 'name:"Miluim Scheduler" lifecycleState:ACTIVE' } });
    const found = (r.body?.projects || []).map((p) => p.projectId).filter((id) => /^miluim-/.test(id) && !firebaseIds.has(id));
    if (found.length) {
      ok(`found the project an earlier run made: ${found[0]}`);
      return found[0];
    }
  } catch {
    // not able to look: carry on
  }
  return "";
}
// Adding Firebase right after the Cloud project is made sometimes fails until Google finishes setting it up: try a few times.
async function addFirebase(id) {
  for (let i = 0; i < 3; i++) {
    if (i) {
      say(`  waiting for Google to finish setting up the project (try ${i + 1} of 3)...`);
      await new Promise((r) => setTimeout(r, 15000));
    }
    const add = fb(["projects:addfirebase", id], { json: true });
    if (add.ok || /already/i.test(add.error + add.out)) {
      ok(`Firebase added to project ${id} (free Spark plan)`);
      return true;
    }
  }
  return false;
}
// The last error lines the firebase tools wrote to firebase-debug.log, if any.
function debugLog() {
  try {
    const t = fs.readFileSync(path.join(ROOT, "firebase-debug.log"), "utf8");
    return t.split("\n").filter((l) => /error|denied|terms|permission|"message"/i.test(l)).slice(-6).join("\n");
  } catch {
    return "";
  }
}
function manualSteps(id) {
  const why = debugLog();
  return [
    `Google did not let this script add Firebase to your project (${id}). Add it by hand once, about a minute:`,
    "  1. Open https://console.firebase.google.com with the same Google account. Accept the terms if asked.",
    "  2. Click \"Create a Firebase project\" (or \"Create a project\").",
    `  3. Below the name box, click \"Add Firebase to Google Cloud project\" and pick \"Miluim Scheduler\" (${id}).`,
    "     If you don't see that link, just type the name: miluim",
    "  4. Click Continue. Turn OFF Google Analytics. Click Create project / Add Firebase, then Continue.",
    "  5. Run the start file again. It finds that project by itself.",
    ...(why ? ["", "Details from Google (firebase-debug.log):", why.slice(-600)] : []),
  ];
}
function tosText() {
  return [
    "Firebase needs you to accept its terms once, and only you can do that:",
    "  1. Open https://console.firebase.google.com and sign in with the same Google account.",
    "  2. If a terms window appears, read it and accept. Do not create a project there.",
    "  3. Close the page and run the start file again.",
  ];
}

// ---------- 4. database and web app ----------
step(4, "Creating the database and the web app");
// A project a few minutes old can refuse these calls (403) until Google finishes giving you access to it,
// so this waits and tries again for up to about 5 minutes before asking you to do it in the console.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const notReady = (t) => /403|permission|has not been used|disabled|propagat/i.test(String(t));
let dbReady = false;
for (let i = 0; i < 10 && !dbReady; i++) {
  if (i) {
    say(`  Google is still setting up the new project, waiting 30 seconds (try ${i + 1} of 10)...`);
    await sleep(30000);
  }
  try {
    await apis.ensure(projectId, "https://firestore.googleapis.com", "firestore", true);
  } catch (e) {
    if (!notReady(e.message)) warn(`could not check the Firestore API (${String(e.message).slice(0, 200)}); trying anyway`);
  }
  const db = fb(["firestore:databases:get", "(default)", "--project", projectId], { json: true });
  if (db.ok) {
    ok(`database exists (${db.result?.locationId || "ok"})`);
    dbReady = true;
    break;
  }
  const c = fb(["firestore:databases:create", "(default)", "--location", LOCATION, "--project", projectId], { json: true });
  if (c.ok) {
    ok(`database created in ${LOCATION}`);
    dbReady = true;
  } else if (!notReady(c.error?.message || c.error)) {
    stop(["Creating the database failed:", String(c.error?.message || c.error).slice(-800)]);
  }
}
if (!dbReady) {
  stop([
    "Google has not finished setting up the project yet. Create the database by hand once, about a minute:",
    `  1. Open https://console.firebase.google.com/project/${projectId}/firestore`,
    "  2. Click \"Create database\". Pick the location me-west1 (Tel Aviv), keep \"production mode\", click Create.",
    "  3. Run the start file again in this same folder. It continues with the same project.",
  ]);
}
const apps = fb(["apps:list", "WEB", "--project", projectId], { json: true });
let app = (apps.result || []).find((a) => a.displayName === "Miluim Web") || (apps.result || [])[0];
if (!app) {
  const c = fb(["apps:create", "WEB", "Miluim Web", "--project", projectId], { json: true });
  if (!c.ok) stop(["Creating the web app failed:", String(c.error?.message || c.error).slice(-800)]);
  app = c.result;
}
const sdk = fb(["apps:sdkconfig", "WEB", app.appId, "--project", projectId], { json: true });
const sdkConfig = sdk.result?.sdkConfig;
if (!sdk.ok || !sdkConfig) stop(["Reading the web app settings failed:", String(sdk.error?.message || sdk.error).slice(-800)]);
const cfgPath = path.join(ROOT, "public", "js", "config.js");
fs.writeFileSync(cfgPath, L.webConfigJs(fs.readFileSync(cfgPath, "utf8"), sdkConfig));
ok("web app ready, settings written to public/js/config.js");

// ---------- 5. owner ----------
step(5, "Setting you as the owner");
fs.writeFileSync(path.join(ROOT, L.LOCAL_RULES), L.ownerRules(fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf8"), [owner]));
const base = JSON.parse(fs.readFileSync(path.join(ROOT, "firebase.json"), "utf8"));
const writeLocal = (withAuth) => fs.writeFileSync(path.join(ROOT, L.LOCAL_CONFIG), `${JSON.stringify(L.localFirebaseJson(base, owner, { withAuth }), null, 2)}\n`);
writeLocal(false);
ok(`only ${owner} gets in, plus emails you add later in the admin page (tab "הרשאות")`);

// ---------- 6. upload ----------
step(6, "Uploading the site and the security rules");
const deployArgs = (only) => ["deploy", "--only", only, "--config", L.LOCAL_CONFIG, "--project", projectId, "--non-interactive", "--force"];
let d = fb(deployArgs("firestore,hosting"), { quiet: true });
if (!d.ok && /default site|hosting site|Could not determine the default site/i.test(d.out)) {
  fb(["hosting:sites:create", projectId, "--project", projectId, "--non-interactive"], { quiet: true });
  d = fb(deployArgs("firestore,hosting"), { quiet: true });
}
if (!d.ok) stop(["Upload failed:", d.out.trim().slice(-1200)]);
ok("site and rules uploaded");
writeLocal(true);
const a = fb(deployArgs("auth"), { quiet: true });
writeLocal(false);
let authManual = !a.ok;
if (a.ok) ok("Sign in with Google is on");
else warn("could not turn on Sign in with Google automatically. One click in the browser, below at the end.");

// ---------- 7. starting list ----------
step(7, "Saving the starting list of people");
const seedJson = fs.readFileSync(path.join(ROOT, "seed", "seed.json"), "utf8");
const client = new Client({ urlPrefix: "https://firestore.googleapis.com", apiVersion: "v1", auth: true });
try {
  const r = await L.writeSeed({
    projectId, seedJson,
    request: async (method, docPath, body, queryParams) => {
      const res = await client.request({ method, path: `/${docPath}`, body, queryParams, resolveOnHTTPError: true });
      return { status: res.status };
    },
  });
  ok(r === "exists" ? "starting list was already saved" : "starting list saved; it loads on your first sign-in to the admin page");
} catch (e) {
  warn(`could not save the starting list (${e.message}). You can import seed/seed.json later in the admin page.`);
}

// ---------- 8. links ----------
step(8, "Done");
const site = `https://${projectId}.web.app`;
const adminUrl = `${site}/admin`;
const authUrl = `https://console.firebase.google.com/project/${projectId}/authentication/providers`;
const lines = [
  `Admin page: ${adminUrl}`,
  `Sign in there with ${owner}.`,
  ...(authManual ? [
    "",
    "One click is left: turn on Sign in with Google.",
    `  1. Open ${authUrl}`,
    "  2. Get started (if shown) > Google > Enable",
    `  3. Support email: ${owner} > Save`,
  ] : []),
];
for (const l of lines) say(`  ${l}`);
fs.writeFileSync(path.join(ROOT, "MY-LINKS.txt"), [
  "שיבוץ מילואים: הקישורים שלך",
  "",
  `דף הניהול: ${adminUrl}`,
  `נכנסים עם חשבון הגוגל ${owner}.`,
  "",
  "לתת גישה למישהו נוסף (למשל אברהם): בדף הניהול, לשונית 🔑 הרשאות, מוסיפים את המייל שלו ובוחרים צפייה או עריכה.",
  "נפתח מייל הזמנה מוכן, ולוחצים שליחה. רק החשבון של אותו מייל יכול להיכנס.",
  ...(authManual ? ["", "נשאר צעד אחד: הפעלת כניסה עם Google", `1. פותחים ${authUrl}`, "2. Get started (אם מופיע) > Google > Enable", `3. Support email: ${owner} > Save`] : []),
  "",
  `פרויקט Firebase: ${projectId} (תוכנית Spark החינמית, בלי כרטיס אשראי)`,
  "",
].join("\n"));
say("\n  These links are also saved in MY-LINKS.txt in this folder.");
