const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createShellReader } = require("../lib/frontend-shell");

test("development shell follows HTML edits without restarting the server", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sanctum-shell-"));
  const filename = path.join(dir, "index.html");
  try {
    fs.writeFileSync(filename, '<link rel="preload" href="/fonts/manrope.woff2">');
    const read = createShellReader(filename);
    assert.match(read(), /manrope/);
    fs.writeFileSync(filename, '<button id="search-toggle">search</button><link rel="preload" href="/fonts/ibm-plex-mono.ttf">');
    assert.match(read(), /search-toggle/);
    assert.match(read(), /ibm-plex-mono/);
    assert.doesNotMatch(read(), /manrope/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("production shell keeps its startup snapshot", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sanctum-shell-"));
  const filename = path.join(dir, "index.html");
  try {
    fs.writeFileSync(filename, "deployed shell");
    const read = createShellReader(filename, { cache: true });
    fs.writeFileSync(filename, "next deployment");
    assert.equal(read(), "deployed shell");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
