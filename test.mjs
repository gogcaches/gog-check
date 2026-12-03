// Each case: start from fixtures/good (a site that passes), change one thing, expect the check to fail naming it.
import { cpSync, mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

const GOOD = new URL("./fixtures/good", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const run = (dir) => spawnSync(process.execPath, [new URL("./check.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), dir], { encoding: "utf8" });
let n = 0, failed = 0;
function t(name, change, expect) {
  const dir = mkdtempSync(join(tmpdir(), "gogcheck-"));
  cpSync(GOOD, dir, { recursive: true });
  const ed = (f, fn) => writeFileSync(join(dir, f), fn(readFileSync(join(dir, f), "utf8")));
  change(dir, ed);
  const r = run(dir);
  const ok = expect === "pass" ? r.status === 0 : r.status === 1 && r.stdout.includes(expect);
  n++; if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "\n" + r.stdout}`);
  rmSync(dir, { recursive: true, force: true });
}
const list = (dir, fn) => { const p = join(dir, "cache.json"); const j = JSON.parse(readFileSync(p, "utf8")); fn(j); writeFileSync(p, JSON.stringify(j)); };

t("the good site passes", () => {}, "pass");
t("a link in a comment is fine", (d, ed) => ed("app.js", (s) => "// see https://developer.mozilla.org/x\n" + s), "pass");
t("a second feature with its own page passes", (d) => {
  mkdirSync(join(d, "draw")); writeFileSync(join(d, "draw/index.html"), "<!doctype html><p>draw</p>");
  list(d, (j) => j.features.push({ id: "draw", label: "draw", icon: "M3 17l4-1 9-9z", page: "/draw/" }));
}, "pass");
// cache.json
t("cache.json missing", (d) => rmSync(join(d, "cache.json")), "cache.json: missing");
t("cache.json not JSON", (d) => writeFileSync(join(d, "cache.json"), "{nope"), "not valid JSON");
t("bad feature id", (d) => list(d, (j) => (j.features[0].id = "Tic Tac")), "id must be 1-24");
t("duplicate feature id", (d) => list(d, (j) => j.features.push({ ...j.features[0] })), "id used twice");
t("icon with markup", (d) => list(d, (j) => (j.features[0].icon = 'M1 1"/><script>')), "icon must be an SVG path");
t("page leaves the site", (d) => list(d, (j) => (j.features[0].page = "/../x")), "page must be a path");
t("page that doesn't exist", (d) => list(d, (j) => (j.features[0].page = "/nope/")), "doesn't exist in the repo");
t("style var not a color", (d) => list(d, (j) => (j.style.vars = { hi: "red;}body{display:none" })), "isn't a color");
t("style var unknown", (d) => list(d, (j) => (j.style.vars = { glow: "#fff" })), `"glow" isn't one of`);
t("font with url()", (d) => list(d, (j) => (j.style.font = "x;src:url(https://e.x/f)")), "font family names only");
t("whole-page mode passes", (d) => list(d, (j) => (j.page = "/")), "pass");
t("whole page that doesn't exist", (d) => list(d, (j) => (j.page = "/box/")), "cache.json page: page \"/box/\" doesn't exist");
t("whole page leaving the site", (d) => list(d, (j) => (j.page = "/../x")), "cache.json page: page must be a path");
// code
t("eval", (d, ed) => ed("app.js", (s) => s + "\neval('1');"), "eval() isn't allowed");
t("new Function", (d, ed) => ed("app.js", (s) => s + "\nnew Function('a');"), "new Function()");
t("fetch to another site", (d, ed) => ed("app.js", (s) => s + "\nfetch('https://evil.example/x');"), "talks to evil.example");
t("document.cookie", (d, ed) => ed("app.js", (s) => s + "\ndocument.cookie;"), "document.cookie");
t("top window", (d, ed) => ed("app.js", (s) => s + "\nwindow.top.location = 'x';"), "top window");
t("parent.location", (d, ed) => ed("app.js", (s) => s + "\nparent.location = 'x';"), "only parent.postMessage");
t("import from a URL", (d, ed) => ed("app.js", (s) => 'import x from "https://cdn.example/x.js";\n' + s), "imports must come from this repo");
t("minified line", (d, ed) => ed("app.js", (s) => s + "\nvar a=" + "1+".repeat(1500) + "1;"), "commit readable source");
t("external script tag", (d, ed) => ed("index.html", (s) => s.replace("</head>", '<script src="https://cdn.example/a.js"></script></head>')), "loads or links cdn.example");
t("protocol-relative src", (d, ed) => ed("index.html", (s) => s.replace("</head>", '<img src="//cdn.example/a.png"></head>')), "//host link");
t("inline script", (d, ed) => ed("index.html", (s) => s.replace("</head>", "<script>alert(1)</script></head>")), "inline <script>");
t("onclick", (d, ed) => ed("index.html", (s) => s.replace("<body>", '<body onclick="x()">')), "inline event handlers");
t("iframe", (d, ed) => ed("index.html", (s) => s.replace("<body>", '<body><iframe src="/"></iframe>')), "<iframe>");
t("css loads a font from another site", (d, ed) => ed("style.css", (s) => "@import url(https://fonts.example/f.css);\n" + s), "loads fonts.example");
t("secret in code", (d, ed) => ed("api.js", (s) => s + "\nconst k = '" + "ab".repeat(32) + "';"), "64-character hex secret");
t("private key file", (d) => writeFileSync(join(d, "key.txt"), "-----BEGIN RSA PRIVATE KEY-----\nx"), "a private key");
t("file type not allowed", (d) => writeFileSync(join(d, "run.exe"), "MZ"), `file type ".exe"`);
t("file too big", (d) => writeFileSync(join(d, "big.png"), Buffer.alloc(6 * 1024 * 1024)), "too big");
t("overscroll-behavior is fine", (d, ed) => ed("style.css", (s) => s + "\nbody { overscroll-behavior: none; }"), "pass");
t("IE behavior: is not", (d, ed) => ed("style.css", (s) => s + "\nbody { behavior: url(x.htc); }"), "scripted CSS");
// _headers
t("_headers missing", (d) => rmSync(join(d, "_headers")), "_headers: missing");
t("CSP opened to another site", (d, ed) => ed("_headers", (s) => s.replace("connect-src 'self'", "connect-src 'self' https://evil.example")), "connect-src allows https://evil.example");
t("CSP unsafe-eval", (d, ed) => ed("_headers", (s) => s.replace("default-src 'self'", "default-src 'self' 'unsafe-eval'")), "allows 'unsafe-eval'");
t("framed by anyone", (d, ed) => ed("_headers", (s) => s.replace("frame-ancestors https://c.gogcaches.app", "frame-ancestors *")), "frame-ancestors must be exactly");
t("CORS header", (d, ed) => ed("_headers", (s) => s + "  Access-Control-Allow-Origin: *\n"), "Access-Control-Allow-Origin");

console.log(`\n${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
