#!/usr/bin/env node
// gog-check: the safety check every card's reference site must pass before it goes live.
//
// Runs as the Cloudflare Pages build command for each card's repo (set in the deck owner's Cloudflare account, so a repo
// can't change or skip it):   npx -y github:gogcaches/gog-check
// Pass -> Pages deploys the repo as it is. Fail -> the build fails, nothing deploys, the card keeps the last version
// that passed, and the commit gets a red X on GitHub with this output in the build log.
//
// Two parts:
//   1. cache.json, by exactly the rules the Worker uses (keep in step with cleanList() in nfc-caches worker/src/index.ts)
//   2. a scan of the code for things a card's site must not do
//
// Usage: node check.mjs [dir]     (default: the current directory). Exit 0 = pass, 1 = fail.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, extname, basename } from "node:path";

const ROOT = process.argv[2] ?? process.cwd();
const CARD = "https://c.gogcaches.app";
const OK_HOSTS = new Set(["c.gogcaches.app", "localhost", "127.0.0.1", "www.w3.org"]); // w3.org = SVG namespaces
const MAX_FILE = 5 * 1024 * 1024, MAX_TOTAL = 25 * 1024 * 1024, MAX_LINE = 2000;
const TEXT = new Set([".html", ".htm", ".css", ".js", ".mjs", ".json", ".md", ".txt", ".svg"]);
const MEDIA = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".mp3", ".ogg", ".wav", ".m4a"]);
const NAMED = new Set(["_headers", "_redirects", ".gitignore", "LICENSE", ".nojekyll"]);
const SKIP_DIRS = new Set([".git", "node_modules", ".github"]);

const problems = [];   // block the deploy
const notes = [];      // shown, don't block
const bad = (file, msg) => problems.push(`${file}: ${msg}`);

// ---------------------------------------------------------------------------------------------------------------
// files
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isSymbolicLink?.()) { bad(rel(p), "links aren't allowed"); continue; }
    if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) walk(p, out); continue; }
    out.push({ path: p, size: st.size });
  }
  return out;
}
const rel = (p) => relative(ROOT, p).replace(/\\/g, "/") || ".";
const files = walk(ROOT);
let total = 0;
for (const f of files) {
  const r = rel(f.path), ext = extname(f.path).toLowerCase();
  total += f.size;
  if (f.size > MAX_FILE) bad(r, `too big (${(f.size / 1048576).toFixed(1)} MB; max 5 MB per file)`);
  if (!(TEXT.has(ext) || MEDIA.has(ext) || NAMED.has(basename(f.path)))) bad(r, `file type "${ext || basename(f.path)}" isn't allowed (pages, styles, scripts, JSON, images, fonts, audio only)`);
}
if (total > MAX_TOTAL) problems.push(`the site is ${(total / 1048576).toFixed(1)} MB in all (max 25 MB)`);

// ---------------------------------------------------------------------------------------------------------------
// 1. cache.json  (same rules as the Worker; here every rejection is named)
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[0-9.]+%?\s*,\s*[0-9.]+%?\s*,\s*[0-9.]+%?\s*(,\s*[0-9.]+\s*)?\))$/i;
const STYLE_VARS = ["bg", "fg", "dim", "hi", "bad", "line", "red"];
function pageOk(who, page) {
  if (!/^\/[A-Za-z0-9._\-/]{0,100}$/.test(page) || page.includes("//") || page.includes("..")) {
    bad(who, `page must be a path on this site like "/" or "/draw/" (got "${page}")`);
  } else {
    const file = page.endsWith("/") ? join(ROOT, page, "index.html") : join(ROOT, page);
    if (!existsSync(file)) bad(who, `page "${page}" doesn't exist in the repo (looked for ${rel(file)})`);
  }
}
function checkList() {
  const p = join(ROOT, "cache.json");
  if (!existsSync(p)) return bad("cache.json", "missing (it lists the hexagons and style this site adds to the card)");
  let j;
  try { j = JSON.parse(readFileSync(p, "utf8")); } catch (e) { return bad("cache.json", `not valid JSON (${e.message})`); }
  if (statSync(p).size > 32 * 1024) bad("cache.json", "bigger than 32 KB; the card won't read it");
  if (!j || typeof j !== "object" || Array.isArray(j)) return bad("cache.json", "must be a JSON object");
  if (typeof j.version !== "number") notes.push(`cache.json: add a "version" number`);
  // "page": the site takes over the card's whole page (a tap opens it). Same path rules as a feature's page.
  if (j.page != null) pageOk("cache.json page", String(j.page));
  const feats = j.features ?? [];
  if (!Array.isArray(feats)) return bad("cache.json", `"features" must be a list`);
  if (feats.length > 8) bad("cache.json", `${feats.length} features; the card shows the first 8 only`);
  const seen = new Set();
  feats.forEach((f, i) => {
    const who = `cache.json features[${i}]${f?.id ? ` "${f.id}"` : ""}`;
    const id = String(f?.id ?? ""), icon = String(f?.icon ?? ""), page = f?.page === undefined ? "/" : String(f.page);
    if (!/^[a-z0-9-]{1,24}$/.test(id)) bad(who, `id must be 1-24 of a-z 0-9 - (got "${id}")`);
    else if (seen.has(id)) bad(who, "id used twice");
    seen.add(id);
    if (String(f?.label ?? "").length > 24) notes.push(`${who}: label is cut to 24 characters`);
    if (!/^[MmLlHhVvCcSsQqTtAaZz0-9 ,.\-]{1,600}$/.test(icon)) {
      bad(who, icon ? "icon must be an SVG path's d only: path letters, numbers, spaces, commas, dots, minus (max 600)" : "icon is missing");
    }
    pageOk(who, page);
  });
  const st = j.style ?? {};
  if (st && typeof st === "object") {
    for (const [k, v] of Object.entries(st.vars ?? {})) {
      if (!STYLE_VARS.includes(k)) bad("cache.json style.vars", `"${k}" isn't one of ${STYLE_VARS.join(" ")}`);
      else if (!COLOR.test(String(v).trim())) bad("cache.json style.vars", `"${k}": "${v}" isn't a color (#hex, rgb(), rgba())`);
    }
    if (st.font != null && !/^[A-Za-z0-9 ,"'-]{1,120}$/.test(String(st.font).trim())) {
      bad("cache.json style.font", "font family names only (letters, numbers, spaces, commas, quotes, -)");
    }
  }
}
checkList();

// ---------------------------------------------------------------------------------------------------------------
// 2. the code scan
// Strip comments so a link in a comment doesn't count (rough, but errs toward checking more, not less).
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const stripHtml = (s) => s.replace(/<!--[\s\S]*?-->/g, "");
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "");

function hostsIn(text) {
  const out = [];
  for (const m of text.matchAll(/\b(?:https?|wss?):\/\/([a-z0-9.-]+)/gi)) out.push(m[1].toLowerCase());
  return out;
}
const JS_RULES = [
  [/\beval\s*\(/, "eval() isn't allowed"],
  [/\bnew\s+Function\b|\bFunction\s*\(/, "new Function() isn't allowed"],
  [/\bset(?:Timeout|Interval)\s*\(\s*["'`]/, "setTimeout/setInterval with a string is eval; pass a function"],
  [/\bdocument\.cookie\b/, "document.cookie isn't allowed"],
  [/\b(?:window\.)?top\s*\./, "reaching the top window isn't allowed (the board lives in a frame)"],
  [/\bparent\s*\.\s*(?:location|document|frames|opener)\b|\bwindow\.parent\s*\.\s*(?:location|document)\b/, "only parent.postMessage is allowed on the card page"],
  [/\bwindow\.open\s*\(/, "window.open isn't allowed"],
  [/\bopener\b/, "window.opener isn't allowed"],
  [/\.sendBeacon\s*\(/, "sendBeacon isn't allowed"],
  [/\bserviceWorker\b/, "service workers aren't allowed"],
  [/\bimportScripts\s*\(/, "importScripts isn't allowed"],
  [/\bdocument\.write(?:ln)?\s*\(/, "document.write isn't allowed"],
  [/\bimport\s*\(\s*[^"'`)\s]/, "import() must name a fixed file in this repo"],
  [/\b(?:import|from)\s*["'`](?:https?:)?\/\//, "imports must come from this repo, not another website"],
];
const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
  [/\bAKIA[0-9A-Z]{16}\b/, "an AWS key"],
  [/\b(?:ghp|gho|ghu|ghs)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{50,}/, "a GitHub token"],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/, "an Anthropic key"],
  [/\bsk-[A-Za-z0-9]{32,}\b/, "an API key"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "a Slack token"],
  [/\b[0-9a-fA-F]{64}\b/, "a 64-character hex secret (looks like a key or tap token)"],
];

for (const f of files) {
  const r = rel(f.path), ext = extname(f.path).toLowerCase(), name = basename(f.path);
  if (!(TEXT.has(ext) || NAMED.has(name)) || f.size > MAX_FILE) continue;
  const raw = readFileSync(f.path, "utf8");
  for (const [re, what] of SECRETS) if (re.test(raw)) bad(r, `contains what looks like ${what}; never commit secrets`);
  if (ext === ".md" || ext === ".txt" || name === ".gitignore" || name === "LICENSE") continue;

  if (ext !== ".json" && ext !== ".svg") {
    const long = raw.split("\n").findIndex((l) => l.length > MAX_LINE);
    if (long >= 0) bad(`${r}:${long + 1}`, `a line over ${MAX_LINE} characters; commit readable source, not minified or scrambled code`);
  }
  if (/[A-Za-z0-9+/]{2000,}={0,2}/.test(raw)) bad(r, "a long base64 blob; put images and files in the repo as files");

  if (ext === ".js" || ext === ".mjs") {
    const code = stripJs(raw);
    for (const [re, msg] of JS_RULES) if (re.test(code)) bad(r, msg);
    for (const h of hostsIn(code)) if (!OK_HOSTS.has(h)) bad(r, `talks to ${h}; a board may only talk to ${CARD}`);
  }
  if (ext === ".html" || ext === ".htm" || ext === ".svg") {
    const html = stripHtml(raw);
    for (const h of hostsIn(html)) if (!OK_HOSTS.has(h)) bad(r, `loads or links ${h}; everything must come from this repo`);
    if (/\b(?:src|href|action)\s*=\s*["']?\s*\/\//i.test(html)) bad(r, "a //host link; everything must come from this repo");
    if (/<\s*(?:iframe|object|embed|base|frame)\b/i.test(html)) bad(r, "<iframe>/<object>/<embed>/<base> aren't allowed");
    if (/<meta[^>]+http-equiv\s*=\s*["']?refresh/i.test(html)) bad(r, "meta refresh isn't allowed");
    if (/\son[a-z]+\s*=/i.test(html)) bad(r, "inline event handlers (onclick=...) don't run here; use addEventListener in a .js file");
    if (/javascript\s*:/i.test(html)) bad(r, "javascript: links aren't allowed");
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!/\bsrc\s*=/.test(m[1]) && m[2].trim()) bad(r, "inline <script> doesn't run here; put it in a .js file");
    }
    if (ext === ".svg" && /<script\b/i.test(html)) bad(r, "scripts inside SVG aren't allowed");
  }
  if (ext === ".css") {
    const css = stripCss(raw);
    for (const h of hostsIn(css)) if (!OK_HOSTS.has(h)) bad(r, `loads ${h}; fonts and images must come from this repo`);
    if (/url\(\s*["']?\s*\/\//i.test(css)) bad(r, "url(//host) isn't allowed; use files in this repo");
    if (/expression\s*\(|(?<![-\w])behavior\s*:|-moz-binding/i.test(css)) bad(r, "scripted CSS isn't allowed");
  }
}

// _headers: the security headers must stay at least this tight.
function checkHeaders() {
  const p = join(ROOT, "_headers");
  if (!existsSync(p)) return bad("_headers", "missing; it sets the security headers (copy it from the starter)");
  const txt = readFileSync(p, "utf8");
  if (/access-control-allow-origin/i.test(txt)) bad("_headers", "Access-Control-Allow-Origin isn't allowed");
  const csps = [...txt.matchAll(/^\s*Content-Security-Policy\s*:\s*(.+)$/gim)].map((m) => m[1]);
  if (!csps.length) return bad("_headers", "needs a Content-Security-Policy for /*");
  csps.forEach((csp) => {
    const d = Object.fromEntries(csp.split(";").map((x) => x.trim()).filter(Boolean)
      .map((x) => { const [k, ...v] = x.split(/\s+/); return [k.toLowerCase(), v]; }));
    if (!d["default-src"]) bad("_headers", "CSP needs default-src");
    if (JSON.stringify(d["frame-ancestors"] ?? []) !== JSON.stringify([CARD])) bad("_headers", `CSP frame-ancestors must be exactly ${CARD}`);
    for (const [k, vals] of Object.entries(d)) {
      if (k === "frame-ancestors") continue;
      for (const v of vals) {
        const ok = ["'self'", "'none'", "data:", "blob:", CARD].includes(v) || (k === "style-src" && v === "'unsafe-inline'");
        if (!ok) bad("_headers", `CSP ${k} allows ${v}; only 'self', data:, blob: and ${CARD} are allowed`);
      }
    }
  });
}
checkHeaders();

// ---------------------------------------------------------------------------------------------------------------
const line = "-".repeat(60);
console.log(line);
console.log("gog-check: the card's safety check");
console.log(line);
for (const n of notes) console.log(`  note  ${n}`);
if (problems.length) {
  for (const p of problems) console.log(`  FAIL  ${p}`);
  console.log(line);
  console.log(`FAILED: ${problems.length} problem${problems.length === 1 ? "" : "s"} above.`);
  console.log("Nothing was deployed. The card keeps the last version that passed.");
  console.log("Fix them, push again, and the card updates within a minute of a green check.");
  process.exit(1);
}
console.log(`PASSED: ${files.length} files checked. Deploying; the card shows it within a minute.`);
