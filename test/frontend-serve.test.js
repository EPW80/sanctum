// Safety net for the frontend split (see the refactor plan). Boots the real server and
// checks how the SPA shell and its static assets are served, so moving CSS/JS out of
// public/index.html can't silently break delivery, config injection, or the CSP.
//
// Run: npm test   (requires a local mongod on 27017)
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");

const PORT = 5010 + (process.pid % 500);
const BASE = `http://localhost:${PORT}`;
const DB = `sanctum_test_frontend_${process.pid}`;
const MONGODB_URI = `mongodb://localhost:27017/${DB}`;
const PUBLIC = path.join(__dirname, "..", "public");

let proc;

// Every file under public/<dir> (empty before the split, populated after).
function assetsIn(dir, ext) {
  const full = path.join(PUBLIC, dir);
  if (!fs.existsSync(full)) return [];
  return fs.readdirSync(full).filter((f) => f.endsWith(ext)).map((f) => `/${dir}/${f}`);
}

before(async () => {
  proc = spawn("node", ["server.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      AUTH_TOKEN: "test-token-123",
      MONGODB_URI,
      NODE_ENV: "test",
      STRIPE_SECRET_KEY: "",
    },
    stdio: "ignore",
  });
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      const j = await (await fetch(`${BASE}/health`)).json();
      if (j.status === "ok") break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error("server did not become ready");
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(async () => {
  if (proc) proc.kill();
  try {
    await mongoose.connect(MONGODB_URI);
    await mongoose.connection.dropDatabase();
  } catch {
    /* best effort */
  }
  await mongoose.disconnect();
});

test("GET / serves the shell with server config injected", async () => {
  const res = await fetch(`${BASE}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^text\/html/);
  const html = await res.text();
  assert.match(html, /<title>sanctum<\/title>/);
  assert.match(html, /id="search-toggle"/);
  assert.match(html, /fonts\/ibm-plex-mono\/IBMPlexMono-Regular\.ttf/);
  assert.doesNotMatch(html, /rel="preload"[^>]*manrope/);
  assert.equal(res.headers.get("cache-control"), "no-cache");
  // No template placeholder may reach the client.
  assert.doesNotMatch(html, /__[A-Z_]+_JSON__|__TIPS_ENABLED__|__SANCTUM_CONFIG__/);
  // Categories from CLAUDE.md must be present in the served page.
  for (const c of ["thought", "reflection", "poem", "story", "lyric", "sketch", "sound", "note"]) {
    assert.ok(html.includes(`"${c}"`), `category ${c} missing from served HTML`);
  }
});

test("deep links serve the shell (hash routes and unknown app paths)", async () => {
  for (const p of ["/index.html", "/post/abc", "/admin"]) {
    const res = await fetch(`${BASE}${p}`);
    assert.equal(res.status, 200, p);
    assert.match(res.headers.get("content-type"), /^text\/html/, p);
  }
});

test("CSP header is present and restrictive", async () => {
  const csp = (await fetch(`${BASE}/`)).headers.get("content-security-policy");
  assert.ok(csp, "missing Content-Security-Policy");
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'self'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-eval'/);
});

test("served index.html has a script the CSP will allow to run", async () => {
  const res = await fetch(`${BASE}/`);
  const csp = res.headers.get("content-security-policy");
  const html = await res.text();
  const tags = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]);
  assert.ok(tags.length > 0, "no <script> tags found");
  const nonceInCsp = /'nonce-([^']+)'/.exec(csp)?.[1];
  for (const attrs of tags) {
    if (/type="application\/json"/.test(attrs)) continue; // data block, never executes
    if (/\bsrc=/.test(attrs)) continue; // external, covered by 'self'
    assert.ok(
      nonceInCsp && attrs.includes(`nonce="${nonceInCsp}"`),
      `inline script without matching nonce: <script${attrs}>`,
    );
  }
});

test("every file in public/js is served as JavaScript", async () => {
  for (const url of assetsIn("js", ".js")) {
    const res = await fetch(`${BASE}${url}`);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get("content-type"), /^(text|application)\/javascript/, url);
  }
});

test("every file in public/css is served as CSS", async () => {
  for (const url of assetsIn("css", ".css")) {
    const res = await fetch(`${BASE}${url}`);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get("content-type"), /^text\/css/, url);
  }
});

test("self-hosted fonts are served under the self-only CSP", async () => {
  for (const url of [
    "/fonts/newsreader/files/newsreader-latin-wght-normal.woff2",
    "/fonts/newsreader/files/newsreader-latin-wght-italic.woff2",
    "/fonts/manrope/files/manrope-latin-wght-normal.woff2",
    "/fonts/press-start-2p/files/press-start-2p-latin-400-normal.woff2",
  ]) {
    const res = await fetch(`${BASE}${url}`);
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get("content-type"), /font\/woff2/, url);
  }
  for (const file of ["Regular", "Medium", "SemiBold", "Italic"]) {
    const res = await fetch(`${BASE}/fonts/ibm-plex-mono/IBMPlexMono-${file}.ttf`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /font\/ttf/);
    assert.ok((await res.arrayBuffer()).byteLength > 1000);
  }
  const csp = (await fetch(`${BASE}/`)).headers.get("content-security-policy");
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /font-src 'self'/);
});

// The catch-all must not answer missing assets with the HTML shell.
test("missing /js and /css files return 404, not the HTML shell", async () => {
  for (const p of ["/js/nope.js", "/css/nope.css"]) {
    const res = await fetch(`${BASE}${p}`);
    assert.equal(res.status, 404, p);
    assert.doesNotMatch(res.headers.get("content-type") || "", /html/, p);
  }
});

test("unknown /api routes do not fall through to the HTML shell", async () => {
  const res = await fetch(`${BASE}/api/does-not-exist`);
  assert.notEqual(res.status, 200);
  assert.doesNotMatch(res.headers.get("content-type") || "", /text\/html/);
});
