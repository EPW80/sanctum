// Integration tests for the Sanctum API. Boots the real server as a subprocess
// against a throwaway database on the local mongod, exercises the HTTP surface,
// then drops the database. Uses only Node built-ins (node:test, fetch) — no deps.
//
// Run: npm test   (requires a local mongod on 27017)
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const mongoose = require("mongoose");

const PORT = 4010 + (process.pid % 500);
const BASE = `http://localhost:${PORT}`;
const TOKEN = "test-token-123";
const DB = `sanctum_test_${process.pid}`;
const MONGODB_URI = `mongodb://localhost:27017/${DB}`;

// 1x1 transparent PNG as a base64 data URI.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC";

let proc;

function api(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function createPost(overrides = {}) {
  const res = await api("POST", "/api/posts", {
    token: TOKEN,
    body: { title: "T", category: "note", content: "body", ...overrides },
  });
  return res;
}

before(async () => {
  proc = spawn("node", ["server.js"], {
    cwd: process.cwd(),
    // STRIPE_SECRET_KEY is blanked (and dotenv won't override a set var) so the tip
    // tests exercise the unconfigured path regardless of the developer's .env.
    env: {
      ...process.env,
      PORT: String(PORT),
      AUTH_TOKEN: TOKEN,
      MONGODB_URI,
      NODE_ENV: "test",
      STRIPE_SECRET_KEY: "",
      ANALYTICS_ENABLED: "true",
      PUBLIC_URL: `http://localhost:${PORT}`,
    },
    stdio: "ignore",
  });
  // Wait for the server + DB to be ready.
  const deadline = Date.now() + 15000;
  for (;;) {
    try {
      const r = await fetch(`${BASE}/health`);
      const j = await r.json();
      if (j.status === "ok") break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error("server did not become ready");
    await new Promise((r) => setTimeout(r, 200));
  }
});

after(async () => {
  if (proc) proc.kill("SIGKILL");
  await mongoose.connect(MONGODB_URI);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

// === Auth ===
test("auth: write without token is 401", async () => {
  const res = await api("POST", "/api/posts", { body: { title: "x", content: "y" } });
  assert.equal(res.status, 401);
});

test("auth: wrong token is 401", async () => {
  const res = await api("POST", "/api/posts", { token: "nope", body: { title: "x", content: "y" } });
  assert.equal(res.status, 401);
});

test("auth: check with valid token is ok", async () => {
  const res = await api("GET", "/api/auth/check", { token: TOKEN });
  assert.equal(res.status, 200);
});

// === Create validation ===
test("create: missing title is 400", async () => {
  const res = await api("POST", "/api/posts", { token: TOKEN, body: { content: "y" } });
  assert.equal(res.status, 400);
});

test("create: missing content is 400", async () => {
  const res = await api("POST", "/api/posts", { token: TOKEN, body: { title: "x" } });
  assert.equal(res.status, 400);
});

test("create: invalid category is 400", async () => {
  const res = await createPost({ category: "bogus" });
  assert.equal(res.status, 400);
});

test("create: rejects media item with neither data nor fileId", async () => {
  const res = await createPost({ media: [{ id: "x", type: "image/png" }] });
  assert.equal(res.status, 400);
});

test("create: valid post returns 201 with postId", async () => {
  const res = await createPost({ title: "Hello", content: "world" });
  assert.equal(res.status, 201);
  const { post } = await res.json();
  assert.match(post.postId, /^post_\d+_[a-z0-9]+$/);
});

// === List, pagination, media stripping, search ===
test("list: paginates with limit + before cursor and reports hasMore", async () => {
  for (let i = 0; i < 3; i++) {
    await createPost({ title: `Page ${i}`, content: `c${i}` });
    await new Promise((r) => setTimeout(r, 5)); // distinct createdAt
  }
  const r1 = await (await api("GET", "/api/posts?limit=2")).json();
  assert.equal(r1.posts.length, 2);
  assert.equal(r1.hasMore, true);
  assert.ok(r1.nextCursor);

  const r2 = await (await api("GET", `/api/posts?limit=2&before=${encodeURIComponent(r1.nextCursor)}`)).json();
  // Cursor strictly advances: no overlap between pages.
  const ids1 = new Set(r1.posts.map((p) => p.postId));
  assert.ok(r2.posts.every((p) => !ids1.has(p.postId)));
});
test("list: pagination does not drop posts sharing a createdAt", async () => {
  // Insert five published posts with an identical createdAt directly, since the
  // create API always stamps its own distinct timestamp.
  await mongoose.connect(MONGODB_URI);
  const ids = [];
  try {
    const collection = mongoose.connection.db.collection("posts");
    const ts = new Date("2060-01-01T00:00:00.000Z");
    for (let i = 0; i < 5; i++) {
      const doc = {
        postId: `post_${Date.now()}_${i.toString(36).padStart(4, "0")}`,
        title: `tied ${i}`,
        category: "note",
        content: `c${i}`,
        status: "published",
        publishAt: null,
        createdAt: ts,
        updatedAt: ts,
      };
      await collection.insertOne(doc);
      ids.push(doc.postId);
    }
  } finally {
    await mongoose.disconnect();
  }

  // The future timestamp sorts these five ahead of everything else, so walking the
  // first pages must surface all five exactly once — none may be dropped by the
  // createdAt equality edge in the cursor.
  const seen = new Set();
  let before = null;
  let pages = 0;
  do {
    const qs = `limit=2${before ? `&before=${encodeURIComponent(before)}` : ""}`;
    const data = await (await api("GET", `/api/posts?${qs}`)).json();
    for (const p of data.posts) seen.add(p.postId);
    before = data.hasMore ? data.nextCursor : null;
    pages += 1;
    if (pages > 10) break; // safety valve against an advance failure
    if (ids.every((id) => seen.has(id))) break;
  } while (before);

  for (const id of ids) assert.ok(seen.has(id), `tied post dropped: ${id}`);
});

test("list: search pages by offset with no repeats", async () => {
  for (let i = 0; i < 3; i++) await createPost({ title: `Zpagesearch ${i}`, content: "c" });
  const r1 = await (await api("GET", "/api/posts?q=Zpagesearch&limit=2")).json();
  assert.equal(r1.posts.length, 2);
  assert.equal(r1.hasMore, true);
  assert.equal(r1.nextCursor, null);
  assert.equal(r1.nextOffset, 2);

  const r2 = await (await api("GET", `/api/posts?q=Zpagesearch&limit=2&offset=${r1.nextOffset}`)).json();
  assert.equal(r2.posts.length, 1);
  assert.equal(r2.hasMore, false);
  const ids1 = new Set(r1.posts.map((p) => p.postId));
  assert.ok(r2.posts.every((p) => !ids1.has(p.postId)));
});

test("list: strips media bytes, keeps thumbnail with url", async () => {
  await createPost({ title: "withmedia", content: "c", media: [{ id: "m1", type: "image/png", data: PNG }] });
  const data = await (await api("GET", "/api/posts?q=withmedia")).json();
  const post = data.posts.find((p) => p.title === "withmedia");
  assert.ok(post, "search found the post");
  assert.equal("media" in post, false); // no media array/bytes on list items
  assert.equal(post.mediaCount, 1);
  assert.match(post.mediaThumbnail.url, /^\/api\/media\/[a-f0-9]{24}$/);
});

test("list: filters by category", async () => {
  await createPost({ title: "poem one", category: "poem", content: "c" });
  const data = await (await api("GET", "/api/posts?category=poem")).json();
  assert.ok(data.posts.length > 0);
  assert.ok(data.posts.every((p) => p.category === "poem"));
});

// === Counts (board category tabs) ===
test("counts: per-category totals of public posts only", async () => {
  const before = (await (await api("GET", "/api/counts")).json()).counts;
  // Every category key is always present, even at zero.
  for (const c of ["thought", "reflection", "poem", "story", "lyric", "sketch", "sound", "note"]) {
    assert.ok(Number.isInteger(before[c]), `counts.${c} is an integer`);
  }
  assert.ok(Number.isInteger(before.all));

  await createPost({ title: "Cpoem1", category: "poem", content: "c" });
  await createPost({ title: "Cpoem2", category: "poem", content: "c" });
  await createPost({ title: "Cnote1", category: "note", content: "c" });
  await createPost({ title: "CdraftZ", category: "poem", content: "draft body", status: "draft" });

  const after = (await (await api("GET", "/api/counts")).json()).counts;
  assert.equal(after.poem, before.poem + 2, "poem counts its public posts");
  assert.equal(after.note, before.note + 1);
  assert.equal(after.all, before.all + 3, "drafts never count toward all");
});

// === Single post + views ===
test("get: invalid id is 400, missing id is 404", async () => {
  assert.equal((await api("GET", "/api/posts/not-valid")).status, 400);
  assert.equal((await api("GET", "/api/posts/post_1700000000000_zzzz")).status, 404);
});

test("get: anonymous read increments viewCount, authed read does not", async () => {
  const { post } = await (await createPost({ title: "views", content: "c" })).json();
  await api("GET", `/api/posts/${post.postId}`); // anon → +1
  const after1 = await (await api("GET", `/api/posts/${post.postId}`)).json(); // anon → +1 (reads value=2 incl this)
  assert.equal(after1.post.viewCount, 2);
  const authed = await (await api("GET", `/api/posts/${post.postId}`, { token: TOKEN })).json();
  assert.equal(authed.post.viewCount, 2); // unchanged by authed read
});

test("get: returns prev/next neighbours carrying just postId and title", async () => {
  const { post: older } = await (await createPost({ title: "NavOlder", content: "c" })).json();
  await new Promise((r) => setTimeout(r, 5)); // distinct createdAt
  const { post: middle } = await (await createPost({ title: "NavMiddle", content: "c" })).json();
  await new Promise((r) => setTimeout(r, 5));
  const { post: newer } = await (await createPost({ title: "NavNewer", content: "c" })).json();

  const data = await (await api("GET", `/api/posts/${middle.postId}`)).json();
  assert.deepEqual(data.prev, { postId: older.postId, title: "NavOlder" });
  assert.deepEqual(data.next, { postId: newer.postId, title: "NavNewer" });
});

test("get: neighbours skip drafts and not-yet-due scheduled posts", async () => {
  const future = new Date(Date.now() + 3600e3).toISOString();
  const { post: first } = await (await createPost({ title: "NavEdgeA", content: "c" })).json();
  await new Promise((r) => setTimeout(r, 5));
  const { post: draft } = await (
    await createPost({ title: "NavEdgeDraft", content: "c", status: "draft" })
  ).json();
  await new Promise((r) => setTimeout(r, 5));
  const { post: sched } = await (
    await createPost({ title: "NavEdgeSched", content: "c", publishAt: future })
  ).json();
  await new Promise((r) => setTimeout(r, 5));
  const { post: last } = await (await createPost({ title: "NavEdgeB", content: "c" })).json();

  // The unpublished pair sitting between them is never linked to, from either side.
  const fromFirst = await (await api("GET", `/api/posts/${first.postId}`)).json();
  assert.deepEqual(fromFirst.next, { postId: last.postId, title: "NavEdgeB" });
  const fromLast = await (await api("GET", `/api/posts/${last.postId}`)).json();
  assert.deepEqual(fromLast.prev, { postId: first.postId, title: "NavEdgeA" });

  // An admin previewing an unpublished post still walks the public set only.
  for (const hidden of [draft, sched]) {
    const view = await (await api("GET", `/api/posts/${hidden.postId}`, { token: TOKEN })).json();
    assert.equal(view.prev.postId, first.postId, `${hidden.title} prev`);
    assert.equal(view.next.postId, last.postId, `${hidden.title} next`);
  }
});


// === Media: GridFS serving, Range, lifecycle cleanup ===
test("media: stored in GridFS and served with correct headers + Range", async () => {
  const { post } = await (
    await createPost({ title: "mediapost", content: "c", media: [{ id: "m1", type: "image/png", data: PNG }] })
  ).json();
  const url = post.media[0].url;
  assert.match(url, /^\/api\/media\/[a-f0-9]{24}$/);

  const full = await api("GET", url);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("content-type"), "image/png");
  assert.equal(full.headers.get("accept-ranges"), "bytes");

  const ranged = await fetch(`${BASE}${url}`, { headers: { Range: "bytes=0-9" } });
  assert.equal(ranged.status, 206);
  assert.match(ranged.headers.get("content-range"), /^bytes 0-9\/\d+$/);
});

test("media: responses are sandboxed so a file can't run as a page", async () => {
  const { post } = await (
    await createPost({ title: "sandboxed", content: "c", media: [{ id: "m1", type: "image/png", data: PNG }] })
  ).json();
  const res = await api("GET", post.media[0].url);
  const csp = res.headers.get("content-security-policy");
  assert.match(csp, /\bsandbox\b/);
  assert.match(csp, /default-src 'none'/);
  assert.equal(res.headers.get("content-disposition"), "inline");
});

test("media: a legacy scriptable file already in GridFS is served as a download", async () => {
  // Simulate an SVG stored before the type allowlist existed.
  await mongoose.connect(MONGODB_URI);
  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "media" });
  const fileId = new mongoose.Types.ObjectId();
  await new Promise((resolve, reject) => {
    const up = bucket.openUploadStreamWithId(fileId, "legacy.svg", { contentType: "image/svg+xml" });
    up.on("finish", resolve).on("error", reject);
    up.end(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>"));
  });
  await mongoose.disconnect();

  // Unattached files are owner-only; the owner still gets a safe download.
  assert.equal((await api("GET", `/api/media/${fileId}`)).status, 404);
  const res = await api("GET", `/api/media/${fileId}`, { token: TOKEN });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/octet-stream");
  assert.equal(res.headers.get("content-disposition"), "attachment");
  assert.match(res.headers.get("content-security-policy"), /\bsandbox\b/);
});

test("media: scriptable types are rejected, including a mislabelled data URI", async () => {
  const svg = "data:image/svg+xml;base64," + Buffer.from("<svg onload=alert(1)/>").toString("base64");
  const html = "data:text/html;base64," + Buffer.from("<script>alert(1)</script>").toString("base64");
  for (const media of [
    [{ id: "m1", type: "image/svg+xml", data: svg }],
    [{ id: "m1", type: "image/png", data: svg }], // declared type lies; the data URI is checked too
    [{ id: "m1", type: "image/png", data: html }],
  ]) {
    const res = await createPost({ title: "badtype", content: "c", media });
    assert.equal(res.status, 400, media[0].data.slice(0, 20));
  }
});

test("media: suffix range returns the last N bytes; unsatisfiable suffix is 416", async () => {
  const { post } = await (
    await createPost({ title: "suffixrange", content: "c", media: [{ id: "m1", type: "image/png", data: PNG }] })
  ).json();
  const url = post.media[0].url;
  const total = (await (await api("GET", url)).arrayBuffer()).byteLength;

  const tail = await fetch(`${BASE}${url}`, { headers: { Range: "bytes=-10" } });
  assert.equal(tail.status, 206);
  assert.equal(tail.headers.get("content-range"), `bytes ${total - 10}-${total - 1}/${total}`);
  assert.equal((await tail.arrayBuffer()).byteLength, 10);

  // Suffix longer than the file clamps to the whole file.
  const big = await fetch(`${BASE}${url}`, { headers: { Range: `bytes=-${total + 100}` } });
  assert.equal(big.status, 206);
  assert.equal(big.headers.get("content-range"), `bytes 0-${total - 1}/${total}`);

  for (const r of ["bytes=-0", "bytes=-"]) {
    const bad = await fetch(`${BASE}${url}`, { headers: { Range: r } });
    assert.equal(bad.status, 416, r);
    assert.equal(bad.headers.get("content-range"), `bytes */${total}`);
  }
});

test("media: invalid id 400, missing id 404", async () => {
  assert.equal((await api("GET", "/api/media/zzz")).status, 400);
  assert.equal((await api("GET", "/api/media/0123456789abcdef01234567")).status, 404);
});

test("media: removing item on update deletes the GridFS file", async () => {
  const { post } = await (
    await createPost({ title: "todrop", content: "c", media: [{ id: "m1", type: "image/png", data: PNG }] })
  ).json();
  const url = post.media[0].url;
  assert.equal((await api("GET", url)).status, 200);

  const upd = await api("PUT", `/api/posts/${post.postId}`, { token: TOKEN, body: { media: [] } });
  assert.equal(upd.status, 200);
  assert.equal((await api("GET", url)).status, 404); // file gone
});

test("media: deleting post removes its GridFS files", async () => {
  const { post } = await (
    await createPost({ title: "todelete", content: "c", media: [{ id: "m1", type: "image/png", data: PNG }] })
  ).json();
  const url = post.media[0].url;
  const del = await api("DELETE", `/api/posts/${post.postId}`, { token: TOKEN });
  assert.equal(del.status, 200);
  assert.equal((await api("GET", url)).status, 404);
  assert.equal((await api("GET", `/api/posts/${post.postId}`)).status, 404);
});

test("update: keeps existing media when re-sent by fileId", async () => {
  const { post } = await (
    await createPost({ title: "keepmedia", content: "c", media: [{ id: "m1", type: "image/png", data: PNG }] })
  ).json();
  const keep = post.media[0];
  const upd = await api("PUT", `/api/posts/${post.postId}`, {
    token: TOKEN,
    body: { content: "edited", media: [{ id: keep.id, type: keep.type, fileId: keep.fileId }] },
  });
  assert.equal(upd.status, 200);
  assert.equal((await api("GET", keep.url)).status, 200); // file still there
});

// === Reactions ===
test("react: valid type increments, invalid type 400", async () => {
  const { post } = await (await createPost({ title: "react", content: "c" })).json();
  const ok = await api("POST", `/api/posts/${post.postId}/react`, { body: { type: "star" } });
  assert.equal(ok.status, 200);
  const { reactions } = await ok.json();
  assert.equal(reactions.star, 1);
  const bad = await api("POST", `/api/posts/${post.postId}/react`, { body: { type: "nope" } });
  assert.equal(bad.status, 400);
});

test("react: draft and future-scheduled posts are 404 and not incremented", async () => {
  const { post: draft } = await (await createPost({ title: "reactdraft", content: "c", status: "draft" })).json();
  const res = await api("POST", `/api/posts/${draft.postId}/react`, { body: { type: "star" } });
  assert.equal(res.status, 404);

  const future = new Date(Date.now() + 86400000).toISOString();
  const { post: sched } = await (await createPost({ title: "reactsched", content: "c", publishAt: future })).json();
  assert.equal((await api("POST", `/api/posts/${sched.postId}/react`, { body: { type: "star" } })).status, 404);

  // Owner view confirms no reaction was recorded.
  const { post: seen } = await (await api("GET", `/api/posts/${draft.postId}`, { token: TOKEN })).json();
  assert.equal(seen.reactions.star || 0, 0);
});

// === Legacy inline media ===
test("update: legacy inline media is rejected as-is but migrates when re-sent as data", async () => {
  const postId = `post_${Date.now()}_leg${Math.floor(Math.random() * 9)}ab`.slice(0, 30);
  await mongoose.connect(MONGODB_URI);
  try {
    await mongoose.connection.collection("posts").insertOne({
      postId, title: "legacy", category: "note", content: "c",
      media: [{ id: "old1", type: "image/png", data: PNG }],
      createdAt: new Date(), updatedAt: new Date(),
    });
  } finally {
    await mongoose.disconnect();
  }

  const { post: detail } = await (await api("GET", `/api/posts/${postId}`)).json();
  const item = detail.media[0];
  assert.equal(item.fileId, undefined);
  assert.ok(item.url.startsWith("data:"));

  // The raw detail shape (what the editor used to echo back) has neither data nor fileId.
  const raw = await api("PUT", `/api/posts/${postId}`, {
    token: TOKEN, body: { media: [{ id: item.id, type: item.type, url: item.url }] },
  });
  assert.equal(raw.status, 400);

  // The editor now re-sends the inline URI as `data`; the server migrates it to GridFS.
  const ok = await api("PUT", `/api/posts/${postId}`, {
    token: TOKEN, body: { content: "edited", media: [{ id: item.id, type: item.type, data: item.url }] },
  });
  assert.equal(ok.status, 200);
  const { post: after } = await (await api("GET", `/api/posts/${postId}`)).json();
  assert.match(after.media[0].url, /^\/api\/media\/[a-f0-9]{24}$/);
});

// === RSS feed ===
test("feed: serves RSS with correct content-type and items", async () => {
  await createPost({ title: "FeedItem", content: "in the feed" });
  const res = await api("GET", "/feed.xml");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/rss\+xml/);
  const xml = await res.text();
  assert.match(xml, /<rss version="2\.0"/);
  assert.match(xml, /<title>FeedItem<\/title>/);
});

// === Drafts & scheduled publishing ===
// Use the search param to confirm presence/absence (publicFilter applies to search too),
// avoiding pagination flakiness as the suite accumulates posts.
async function listTitles(qs, token) {
  const data = await (await api("GET", `/api/posts${qs}`, token ? { token } : {})).json();
  return data.posts.map((p) => p.title);
}

test("draft: hidden from public list, feed, and single GET; visible to admin", async () => {
  const { post } = await (
    await createPost({ title: "ZdraftZ", content: "secret draft", status: "draft" })
  ).json();
  assert.equal(post.status, "draft");

  assert.ok(!(await listTitles("?q=ZdraftZ")).includes("ZdraftZ"), "absent from public search");
  const feed = await (await api("GET", "/feed.xml")).text();
  assert.ok(!feed.includes("ZdraftZ"), "absent from feed");
  assert.equal((await api("GET", `/api/posts/${post.postId}`)).status, 404, "anon single 404");

  // Admin (valid token) sees it via single GET and ?status=all.
  assert.equal((await api("GET", `/api/posts/${post.postId}`, { token: TOKEN })).status, 200, "admin single ok");
  assert.ok((await listTitles("?q=ZdraftZ&status=all", TOKEN)).includes("ZdraftZ"), "present for admin");
  // ?status=all without a valid token is ignored — draft stays filtered.
  assert.ok(!(await listTitles("?q=ZdraftZ&status=all")).includes("ZdraftZ"), "status=all ignored without token");
});

test("scheduled: future hidden publicly, past visible", async () => {
  const future = new Date(Date.now() + 3600e3).toISOString();
  const past = new Date(Date.now() - 3600e3).toISOString();
  const { post: f } = await (await createPost({ title: "ZfutureZ", content: "later", publishAt: future })).json();
  const { post: p } = await (await createPost({ title: "ZpastZ", content: "earlier", publishAt: past })).json();

  assert.ok(!(await listTitles("?q=ZfutureZ")).includes("ZfutureZ"), "future hidden");
  assert.equal((await api("GET", `/api/posts/${f.postId}`)).status, 404, "future single 404");
  assert.ok((await listTitles("?q=ZpastZ")).includes("ZpastZ"), "past visible");
  assert.equal((await api("GET", `/api/posts/${p.postId}`)).status, 200, "past single ok");
});

test("legacy post without status/publishAt is publicly visible", async () => {
  const postId = `post_${Date.now()}_leg1`;
  const conn = await mongoose.createConnection(MONGODB_URI).asPromise();
  await conn.collection("posts").insertOne({
    postId, title: "ZlegacyZ", category: "note", content: "old post", createdAt: new Date(),
  });
  await conn.close();
  assert.ok((await listTitles("?q=ZlegacyZ")).includes("ZlegacyZ"), "legacy visible in list");
  assert.equal((await api("GET", `/api/posts/${postId}`)).status, 200, "legacy single ok");
});

test("validation: bad status/publishAt 400; draft create returns draft", async () => {
  assert.equal((await createPost({ title: "x", content: "y", status: "bogus" })).status, 400);
  assert.equal((await createPost({ title: "x", content: "y", publishAt: "not-a-date" })).status, 400);
  const res = await createPost({ title: "okdraft", content: "y", status: "draft" });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).post.status, "draft");
});

// === Tags ===
test("tags: normalized (lowercased, trimmed, deduped) on create", async () => {
  const res = await createPost({ title: "tagged", content: "c", tags: [" Poetry ", "poetry", "Night Sky"] });
  assert.equal(res.status, 201);
  const { post } = await res.json();
  assert.deepEqual(post.tags, ["poetry", "night sky"]);
});

test("tags: ?tag= filters the list (normalized) and appears in serialization", async () => {
  await createPost({ title: "Zhas-tagZ", content: "c", tags: ["botany"] });
  await createPost({ title: "ZnotagZ", content: "c" });
  const titles = (await (await api("GET", "/api/posts?tag=BOTANY")).json()).posts.map((p) => p.title);
  assert.ok(titles.includes("Zhas-tagZ"), "tagged post present");
  assert.ok(!titles.includes("ZnotagZ"), "untagged post absent");
  const data = await (await api("GET", "/api/posts?tag=botany")).json();
  assert.deepEqual(data.posts.find((p) => p.title === "Zhas-tagZ").tags, ["botany"]);
});

test("tags: update replaces the set", async () => {
  const { post } = await (await createPost({ title: "retag", content: "c", tags: ["old"] })).json();
  const upd = await api("PUT", `/api/posts/${post.postId}`, { token: TOKEN, body: { tags: ["new", "fresh"] } });
  assert.equal(upd.status, 200);
  const { post: got } = await (await api("GET", `/api/posts/${post.postId}`, { token: TOKEN })).json();
  assert.deepEqual(got.tags, ["new", "fresh"]);
});

test("tags: validation — too many or too long is 400", async () => {
  const many = Array.from({ length: 11 }, (_, i) => `t${i}`);
  assert.equal((await createPost({ title: "x", content: "y", tags: many })).status, 400);
  assert.equal((await createPost({ title: "x", content: "y", tags: ["a".repeat(31)] })).status, 400);
  assert.equal((await createPost({ title: "x", content: "y", tags: "notarray" })).status, 400);
});

// The test server boots without STRIPE_SECRET_KEY, so these cover the unconfigured
// path — no Stripe call is ever made.
test("tip: disabled without a Stripe key", async () => {
  const res = await api("POST", "/api/tip", { body: { amount: 3 } });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "tips unavailable");
  assert.equal((await api("GET", "/api/tip/cs_test_1234567890")).status, 503);
});

test("tip: amount must be whitelisted", async () => {
  for (const amount of [7, -1, 0, 3.5, "3", null]) {
    const res = await api("POST", "/api/tip", { body: { amount } });
    assert.equal(res.status, 400, `amount ${JSON.stringify(amount)} should be rejected`);
    assert.equal((await res.json()).error, "invalid amount");
  }
  assert.equal((await api("POST", "/api/tip", { body: {} })).status, 400);
});

test("tip: malformed session id is 400", async () => {
  assert.equal((await api("GET", "/api/tip/not-a-session")).status, 400);
  assert.equal((await api("GET", "/api/tip/cs_short")).status, 400);
});

// === Anonymous daily analytics ===
async function analyticsSummary(days = 7) {
  return (await api("GET", `/api/analytics/summary?days=${days}`, { token: TOKEN })).json();
}
const pageview = (body, token) => api("POST", "/api/analytics/pageview", { body, token });

test("analytics: private summary and strict input validation", async () => {
  assert.equal((await api("GET", "/api/analytics/summary")).status, 401);
  assert.equal((await api("GET", "/api/analytics/summary", { token: "bad" })).status, 401);
  for (const days of ["0", "8", "91", "7.0", "7&days=30"]) {
    assert.equal((await api("GET", `/api/analytics/summary?days=${days}`, { token: TOKEN })).status, 400);
  }
  for (const body of [null, [], {}, { target: "admin" }, { target: "board", postId: "post_a" }, { target: "post", postId: {} }, { target: "board", referrer: "https://news.test/path" }, { target: "board", search: "private" }]) {
    assert.equal((await pageview(body)).status, 400);
  }
  assert.equal((await pageview({ target: "board", referrer: "a".repeat(2000) })).status, 413);
  const data = await analyticsSummary();
  assert.equal(data.daily.length, 7);
  assert.equal(data.timezone, "UTC");
  for (const days of [30, 90]) assert.equal((await analyticsSummary(days)).daily.length, days);
});

test("analytics: concurrent totals, normalized sources, and owner exclusion", async () => {
  const { post } = await (await createPost({ title: "analytics post" })).json();
  const before = await analyticsSummary();
  const results = await Promise.all(Array.from({ length: 20 }, () => pageview({ target: "post", postId: post.postId, referrer: "NEWS.EXAMPLE" })));
  assert.ok(results.every((r) => r.status === 204));
  assert.equal((await pageview({ target: "board", referrer: "localhost" })).status, 204);
  assert.equal((await pageview({ target: "board" }, TOKEN)).status, 204);
  const after = await analyticsSummary();
  assert.equal(after.totals.pageviews - before.totals.pageviews, 21);
  assert.equal(after.topPosts.find((p) => p.postId === post.postId).pageviews, 20);
  assert.ok(after.sources.some((r) => r.source === "news.example"));
  assert.ok(after.sources.some((r) => r.source === "direct / internal"));
  const dailyTotal = after.daily.reduce((n, d) => n + d.pageviews, 0);
  assert.equal(after.totals.pageviews, dailyTotal);
  assert.equal(after.daily.filter((d) => d.pageviews > 0).length, 1);
  assert.equal((await pageview({ target: "post", postId: "post_1234567890_abcd" })).status, 404);
});

test("analytics: hidden posts excluded, historical titles protected", async () => {
  const { post } = await (await createPost({ title: "private later" })).json();
  await pageview({ target: "post", postId: post.postId });
  await api("PUT", `/api/posts/${post.postId}`, { token: TOKEN, body: { status: "draft" } });
  assert.equal((await pageview({ target: "post", postId: post.postId })).status, 404);
  assert.equal((await analyticsSummary()).topPosts.find((p) => p.postId === post.postId).title, "Unavailable post");
  await api("DELETE", `/api/posts/${post.postId}`, { token: TOKEN });
  assert.equal((await analyticsSummary()).topPosts.find((p) => p.postId === post.postId).title, "Unavailable post");
  const { post: scheduled } = await (await createPost({ publishAt: new Date(Date.now() + 86400000).toISOString() })).json();
  assert.equal((await pageview({ target: "post", postId: scheduled.postId })).status, 404);
});

test("analytics: reactions are recorded after success, excluding owner", async () => {
  const { post } = await (await createPost()).json();
  const before = await analyticsSummary();
  await api("POST", `/api/posts/${post.postId}/react`, { body: { type: "star" } });
  await api("POST", `/api/posts/${post.postId}/react`, { token: TOKEN, body: { type: "star" } });
  await api("POST", `/api/posts/${post.postId}/react`, { body: { type: "invalid" } });
  const after = await analyticsSummary();
  assert.equal(after.totals.reactions - before.totals.reactions, 1);
  assert.equal(after.reactions.star - before.reactions.star, 1);
  const detail = await (await api("GET", `/api/posts/${post.postId}`, { token: TOKEN })).json();
  assert.equal(detail.post.reactions.star, 2);
});

test("analytics: retention enforced before TTL cleanup and ranking ties are stable", async () => {
  await mongoose.connect(MONGODB_URI);
  try {
    const { Traffic, Reactions } = require("../lib/analytics");
    const day = new Date(new Date().toISOString().slice(0, 10));
    await Traffic.create([
      { day, page: "board", source: "expired.test", count: 10000, expiresAt: new Date(Date.now() - 1000) },
      { day: new Date(+day - 90 * 86400000), page: "board", source: "old.test", count: 10000, expiresAt: new Date(Date.now() + 86400000) },
      ...["tie-b.test", "tie-a.test"].map((source) => ({ day, page: "board", source, count: 3, expiresAt: new Date(+day + 90 * 86400000) })),
    ]);
    await Reactions.create({ day, postId: "post_1234567890_abcd", type: "moon", count: 10000, expiresAt: new Date(Date.now() - 1000) });
    const data = await analyticsSummary(90);
    assert.ok(!data.sources.some((r) => ["expired.test", "old.test"].includes(r.source)));
    assert.ok(data.totals.pageviews < 10000);
    assert.ok(data.totals.reactions < 10000);
    assert.deepEqual(data.sources.filter((r) => r.source.startsWith("tie-")).map((r) => r.source), ["tie-a.test", "tie-b.test"]);
  } finally { await mongoose.disconnect(); }
});

test("analytics: aggregate write failure does not fail views or reactions", async () => {
  const { post } = await (await createPost()).json();
  await mongoose.connect(MONGODB_URI);
  const { Traffic, Reactions } = require("../lib/analytics");
  try {
    await Promise.all([Traffic.init(), Reactions.init()]);
    for (const model of [Traffic, Reactions]) {
      await mongoose.connection.db.command({ collMod: model.collection.name, validator: { $expr: { $eq: [1, 0] } }, validationLevel: "strict", validationAction: "error" });
    }
    assert.equal((await pageview({ target: "post", postId: post.postId })).status, 204);
    const reaction = await api("POST", `/api/posts/${post.postId}/react`, { body: { type: "bloom" } });
    assert.equal(reaction.status, 200);
    assert.equal((await reaction.json()).reactions.bloom, 1);
    const detail = await api("GET", `/api/posts/${post.postId}`, { token: TOKEN });
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).post.reactions.bloom, 1);
  } finally {
    for (const model of [Traffic, Reactions]) {
      await mongoose.connection.db.command({ collMod: model.collection.name, validator: {} });
    }
    await mongoose.disconnect();
  }
});

test("analytics: disabling stops collection and exposes the disabled state", async () => {
  const disabledPort = PORT + 1000;
  const base = `http://localhost:${disabledPort}`;
  const disabled = spawn("node", ["server.js"], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(disabledPort), AUTH_TOKEN: TOKEN, MONGODB_URI,
      NODE_ENV: "test", STRIPE_SECRET_KEY: "", ANALYTICS_ENABLED: "false", PUBLIC_URL: base },
    stdio: "ignore",
  });
  try {
    const deadline = Date.now() + 10000;
    for (;;) {
      try { if ((await (await fetch(base + "/health")).json()).status === "ok") break; } catch { /* Starting. */ }
      if (Date.now() > deadline) throw new Error("disabled server did not start");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const before = await analyticsSummary();
    const headers = { Authorization: `Bearer ${TOKEN}` };
    const result = await fetch(base + "/api/analytics/summary", { headers });
    assert.deepEqual(await result.json(), { enabled: false });
    assert.equal((await fetch(base + "/api/analytics/summary")).status, 401);
    const html = await (await fetch(base)).text();
    assert.match(html, /"analyticsEnabled":false/);
    assert.equal((await fetch(base + "/api/analytics/pageview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: "board" }) })).status, 204);
    const { post } = await (await createPost()).json();
    const reaction = await fetch(base + `/api/posts/${post.postId}/react`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: "moon" }) });
    assert.equal(reaction.status, 200);
    assert.equal((await reaction.json()).reactions.moon, 1);
    assert.deepEqual((await analyticsSummary()).totals, before.totals);
  } finally { disabled.kill("SIGKILL"); }
});

// Streamed track uploads use the existing post endpoints and GridFS read path.
function multipartTrack(overrides = {}, { audioBytes = Buffer.from('test-audio'), imageBytes, audioType = 'audio/mpeg' } = {}) {
  const media = [{ id: 'stream_audio', type: audioType, upload: 'audio', duration: 12.5, peaks: [.1, .8, .4] }];
  if (imageBytes) media.push({ id: 'stream_cover', type: 'image/png', upload: 'artwork' });
  const form = new FormData();
  form.append('post', JSON.stringify({ title: 'streamed track', category: 'sound', content: '', artist: 'Test artist', tags: ['streamtest'], media, ...overrides }));
  form.append('audio', new Blob([audioBytes], { type: audioType }), 'track.mp3');
  if (imageBytes) form.append('artwork', new Blob([imageBytes], { type: 'image/png' }), 'cover.png');
  return form;
}
const sendMultipart = (method, path, body, token = TOKEN) => fetch(BASE + path, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body });
async function gridFileCount() {
  const connection = await mongoose.createConnection(MONGODB_URI).asPromise();
  try { return await connection.db.collection('media.files').countDocuments(); }
  finally { await connection.close(); }
}

test('tracks: multipart audio-only post streams to GridFS with artist, duration and peaks', async () => {
  const result = await sendMultipart('POST', '/api/posts', multipartTrack({}, { imageBytes: Buffer.from('cover') }));
  assert.equal(result.status, 201, await result.clone().text());
  const { post } = await result.json();
  assert.equal(post.content, ''); assert.equal(post.artist, 'Test artist');
  assert.equal(post.media[0].duration, 12.5); assert.deepEqual(post.media[0].peaks, [.1, .8, .4]);
  const range = await api('GET', post.media[0].url, { });
  assert.equal(await range.text(), 'test-audio');
  const partial = await fetch(BASE + post.media[0].url, { headers: { Range: 'bytes=0-3' } });
  assert.equal(partial.status, 206); assert.equal(await partial.text(), 'test');
  const list = await (await api('GET', '/api/posts?hasAudio=true&tag=streamtest')).json();
  const track = list.posts.find((p) => p.postId === post.postId);
  assert.equal(track.audio[0].url, post.media[0].url); assert.equal(track.artwork, post.media[1].url);
  assert.equal('media' in track, false);
});

test('tracks: audio filter runs before pagination and hides drafts and scheduled tracks', async () => {
  await createPost({ title: 'not a recording', tags: ['musiconly'] });
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const response = await sendMultipart('POST', '/api/posts', multipartTrack({ title: `recording ${i}`, tags: ['musiconly'] }));
    assert.equal(response.status, 201); ids.push((await response.json()).post.postId);
  }
  await sendMultipart('POST', '/api/posts', multipartTrack({ tags: ['musiconly'], status: 'draft' }));
  await sendMultipart('POST', '/api/posts', multipartTrack({ tags: ['musiconly'], publishAt: '2099-01-01T00:00:00Z' }));
  const page1 = await (await api('GET', '/api/posts?hasAudio=true&tag=musiconly&limit=2')).json();
  assert.equal(page1.posts.length, 2); assert.equal(page1.hasMore, true);
  const page2 = await (await api('GET', `/api/posts?hasAudio=true&tag=musiconly&limit=2&before=${encodeURIComponent(page1.nextCursor)}`)).json();
  assert.equal(page2.posts.length, 1); assert.equal(page2.hasMore, false);
  assert.deepEqual(new Set([...page1.posts, ...page2.posts].map((p) => p.postId)), new Set(ids));
});

test('tracks: auth and metadata failures leave no uploaded files', async () => {
  const before = await gridFileCount();
  assert.equal((await sendMultipart('POST', '/api/posts', multipartTrack(), '')).status, 401);
  const invalid = await sendMultipart('POST', '/api/posts', multipartTrack({ title: '' }));
  assert.equal(invalid.status, 400);
  const malformed = new FormData(); malformed.append('post', '{bad');
  malformed.append('audio', new Blob(['audio'], { type: 'audio/mpeg' }), 'a.mp3');
  assert.equal((await sendMultipart('POST', '/api/posts', malformed)).status, 400);
  const unreferenced = multipartTrack({ media: [] });
  assert.equal((await sendMultipart('POST', '/api/posts', unreferenced)).status, 400);
  // The downstream finally may complete just after the response is received.
  for (let i = 0; i < 20 && await gridFileCount() !== before; i++) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(await gridFileCount(), before);
});

test('tracks: invalid MIME, waveform and artist metadata are rejected', async () => {
  const badType = await sendMultipart('POST', '/api/posts', multipartTrack({}, { audioType: 'text/html' }));
  assert.equal(badType.status, 400);
  for (const patch of [{ artist: {} }, { media: [{ id: 'x', type: 'audio/mpeg', upload: 'audio', peaks: [2] }] }, { media: [{ id: 'x', type: 'audio/mpeg', upload: 'audio', duration: -1 }] }]) {
    const response = await sendMultipart('POST', '/api/posts', multipartTrack(patch));
    assert.equal(response.status, 400, await response.text());
  }
});

test('tracks: successful replacement deletes old audio; failed replacement preserves it', async () => {
  const created = await (await sendMultipart('POST', '/api/posts', multipartTrack())).json();
  const original = created.post;
  const bad = await sendMultipart('PUT', `/api/posts/${original.postId}`, multipartTrack({ title: '' }));
  assert.equal(bad.status, 400); assert.equal((await api('GET', original.media[0].url)).status, 200);
  const saved = await sendMultipart('PUT', `/api/posts/${original.postId}`, multipartTrack({ title: 'replacement', artist: 'New artist' }));
  assert.equal(saved.status, 200, await saved.clone().text());
  const updated = (await saved.json()).post;
  assert.equal(updated.artist, 'New artist'); assert.notEqual(updated.media[0].fileId, original.media[0].fileId);
  assert.equal((await api('GET', original.media[0].url)).status, 404);
  assert.equal((await api('GET', updated.media[0].url)).status, 200);
});

test('tracks: 100MB audio limit is inclusive and artwork retains its 12MB limit', async () => {
  const bytes = Buffer.alloc(100 * 1024 * 1024);
  const accepted = await sendMultipart('POST', '/api/posts', multipartTrack({}, { audioBytes: bytes }));
  assert.equal(accepted.status, 201, await accepted.clone().text());
  const post = (await accepted.json()).post;
  const range = await fetch(BASE + post.media[0].url, { headers: { Range: 'bytes=-10' } });
  assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 10);
  const before = await gridFileCount();
  const tooBig = await sendMultipart('POST', '/api/posts', multipartTrack({}, { audioBytes: Buffer.alloc(bytes.length + 1) }));
  assert.equal(tooBig.status, 413);
  const imageTooBig = await sendMultipart('POST', '/api/posts', multipartTrack({}, { imageBytes: Buffer.alloc(12 * 1024 * 1024 + 1) }));
  assert.equal(imageTooBig.status, 413);
  assert.equal(await gridFileCount(), before);
  await api('DELETE', `/api/posts/${post.postId}`, { token: TOKEN });
});

test('tracks: a disconnected multipart upload removes partial GridFS data', async () => {
  const http = require('node:http');
  const before = await gridFileCount();
  const boundary = 'sanctum-abort-boundary';
  const metadata = JSON.stringify({ title: 'cancelled', content: '', category: 'sound', media: [{ id: 'a', type: 'audio/mpeg', upload: 'audio' }] });
  await new Promise((resolve, reject) => {
    const request = http.request(`${BASE}/api/posts`, { method: 'POST', headers: {
      Authorization: `Bearer ${TOKEN}`, 'Content-Type': `multipart/form-data; boundary=${boundary}`,
    } });
    request.on('error', (error) => { if (error.code === 'ECONNRESET') resolve(); else reject(error); });
    request.write(`--${boundary}\r\nContent-Disposition: form-data; name="post"\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename="cancelled.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n`);
    request.write(Buffer.alloc(1024 * 1024));
    setTimeout(() => { request.destroy(); resolve(); }, 100);
  });
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    if (await gridFileCount() === before) break;
  }
  assert.equal(await gridFileCount(), before);
  const query = await (await api('GET', '/api/posts?q=cancelled')).json();
  assert.equal(query.posts.length, 0);
});

test('tracks: inline legacy audio gets a seekable list URL without migration or view increments', async () => {
  const postId = `post_${Date.now()}_legacya`;
  const connection = await mongoose.createConnection(MONGODB_URI).asPromise();
  try {
    await connection.db.collection('posts').insertOne({ postId, title: 'Legacy sound', category: 'sound', content: '',
      media: [{ id: 'old_audio', type: 'audio/mpeg', data: 'data:audio/mpeg;base64,' + Buffer.from('legacy recording').toString('base64') }],
      viewCount: 7, createdAt: new Date(), updatedAt: new Date(), tags: ['legacyrecording'],
    });
    const list = await (await api('GET', '/api/posts?hasAudio=true&tag=legacyrecording')).json();
    assert.equal(list.posts.length, 1);
    const url = list.posts[0].audio[0].url;
    assert.equal(url, `/api/posts/${postId}/media/old_audio`);
    assert.equal(JSON.stringify(list).includes('base64'), false);
    const full = await api('GET', url);
    assert.equal(full.status, 200); assert.equal(await full.text(), 'legacy recording');
    const range = await fetch(BASE + url, { headers: { Range: 'bytes=-9' } });
    assert.equal(range.status, 206); assert.equal(await range.text(), 'recording');
    const unsatisfiable = await fetch(BASE + url, { headers: { Range: 'bytes=999-' } });
    assert.equal(unsatisfiable.status, 416);
    assert.equal((await connection.db.collection('posts').findOne({ postId })).viewCount, 7);
    await connection.db.collection('posts').updateOne({ postId }, { $set: { status: 'draft' } });
    assert.equal((await api('GET', url)).status, 404);
    assert.equal((await api('GET', url, { token: TOKEN })).status, 200);
  } finally { await connection.close(); }
});

test('catalog: UTC years, public facets and duration totals cover the complete collection', async () => {
  const connection = await mongoose.createConnection(MONGODB_URI).asPromise();
  const ids = Array.from({length: 6}, (_,i) => `post_${Date.now()}_cat${i}`);
  const fixture = (i, date, extra = {}) => ({ postId: ids[i], title: 'catalog fixture', content: 'catalog fixture', category: 'sound', tags: ['catalogfixture'], createdAt: new Date(date), status: 'published', publishAt: null,
    media: [{ id: 'a', type: 'audio/wav', duration: 30 }], ...extra });
  try {
    await connection.collection('posts').insertMany([
      fixture(0, '2024-12-31T23:59:59.999Z'),
      fixture(1, '2025-01-01T00:00:00Z'),
      fixture(2, '2025-06-01T00:00:00Z', { category: 'sketch', media: [{ id: 'a', type: 'audio/mp3' }, { id: 'b', type: 'audio/wav', duration: 12 }] }),
      fixture(3, '2025-07-01T00:00:00Z', { status: 'draft' }),
      fixture(4, '2025-08-01T00:00:00Z', { publishAt: new Date('2099-01-01') }),
      fixture(5, '2025-09-01T00:00:00Z', { category: 'note', media: [] }),
    ]);
    const summary = await (await api('GET', '/api/posts/summary?hasAudio=true&tag=catalogfixture&year=2025&category=sound&status=all', { token: TOKEN })).json();
    assert.equal(summary.total, 1);
    assert.equal(summary.knownDurationSec, 30);
    assert.equal(summary.unknownDurationCount, 0);
    assert.deepEqual(summary.years, [{ year: 2025, count: 1 }, { year: 2024, count: 1 }]);
    assert.deepEqual(summary.categories, { sound: 1, sketch: 1 });
    const all = await (await api('GET', '/api/posts/summary?hasAudio=true&tag=catalogfixture')).json();
    assert.equal(all.total, 3); assert.equal(all.knownDurationSec, 72); assert.equal(all.unknownDurationCount, 1);
    const listed = await (await api('GET', '/api/posts?year=2025&tag=catalogfixture')).json();
    assert.equal(listed.posts.length, 3);
    assert.ok(listed.posts.every((p) => p.createdAt.startsWith('2025')));
    assert.equal((await api('GET', '/api/posts?year=invalid')).status, 400);
    assert.equal((await api('GET', '/api/posts/summary?year=9999')).status, 400);
  } finally { await connection.collection('posts').deleteMany({ postId: { $in: ids } }); await connection.close(); }
});

test('catalog: oldest pagination traverses tied timestamps without duplicates or omissions', async () => {
  const connection = await mongoose.createConnection(MONGODB_URI).asPromise();
  const ids = Array.from({length: 5}, (_,i) => `post_${Date.now()}_old${i}`);
  try {
    await connection.collection('posts').insertMany(ids.map((postId,i) => ({ postId, title: `oldest ${i}`, content: 'body', category: 'note', tags: ['oldestfixture'], createdAt: new Date(i < 3 ? '2023-01-01' : '2023-01-02'), status: 'published', publishAt: null })));
    const found = []; let cursor = '';
    do {
      const data = await (await api('GET', `/api/posts?sort=oldest&tag=oldestfixture&limit=2${cursor ? `&before=${encodeURIComponent(cursor)}` : ''}`)).json();
      found.push(...data.posts.map((p) => p.postId)); cursor = data.nextCursor;
    } while (cursor);
    assert.deepEqual(found, ids); assert.equal(new Set(found).size, 5);
  } finally { await connection.collection('posts').deleteMany({ postId: { $in: ids } }); await connection.close(); }
});

// === Security hardening ===
function rawFetch(path, opts = {}) {
  return fetch(`${BASE}${path}`, { redirect: "manual", ...opts });
}

test("security: draft media is 404 anonymously and private for the owner", async () => {
  const res = await createPost({ title: "draft media", status: "draft", media: [{ id: "m1", type: "image/png", data: PNG }] });
  assert.equal(res.status, 201);
  const { post } = await res.json();
  const fileId = post.media[0].fileId;
  assert.equal((await api("GET", `/api/media/${fileId}`)).status, 404);
  const owner = await api("GET", `/api/media/${fileId}`, { token: TOKEN });
  assert.equal(owner.status, 200);
  assert.equal(owner.headers.get("cache-control"), "private, no-store");
  // Publishing makes it public again.
  await api("PUT", `/api/posts/${post.postId}`, { token: TOKEN, body: { status: "published" } });
  assert.equal((await api("GET", `/api/media/${fileId}`)).status, 200);
});

test("security: authenticated API responses are private and vary on Authorization", async () => {
  const authed = await api("GET", "/api/posts?status=all", { token: TOKEN });
  assert.equal(authed.headers.get("cache-control"), "private, no-store");
  assert.match(authed.headers.get("vary") || "", /Authorization/i);
  const anon = await api("GET", "/api/posts");
  assert.notEqual(anon.headers.get("cache-control"), "private, no-store");
  assert.match(anon.headers.get("vary") || "", /Authorization/i);
});

test("security: public JSON bodies are capped; authenticated legacy posts are not", async () => {
  const big = JSON.stringify({ type: "star", pad: "x".repeat(300 * 1024) });
  const res = await rawFetch("/api/posts/post_1234567890_abcd/react", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: big,
  });
  assert.equal(res.status, 413);
  const body = await res.json();
  assert.equal(body.error, "request body too large");
  const content = "y".repeat(40_000);
  const media = [{ id: "m1", type: "image/png", data: PNG }];
  const ok = await createPost({ title: "large", content, tags: [], media, artist: "a".repeat(100) });
  assert.equal(ok.status, 201);
  // An unauthenticated large post is rejected before its body is parsed.
  const anon = await rawFetch("/api/posts", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "x", content: "z".repeat(2 * 1024 * 1024) }),
  });
  assert.equal(anon.status, 401);
});

test("security: malformed JSON returns a JSON error without a stack trace", async () => {
  const res = await rawFetch("/api/posts/post_1234567890_abcd/react", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json",
  });
  assert.equal(res.status, 400);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { error: "invalid JSON body" });
  assert.doesNotMatch(text, /at .*\.js|node_modules/);
});

test("security: hardening headers are present and x-powered-by is gone", async () => {
  const res = await rawFetch("/");
  assert.equal(res.headers.get("x-powered-by"), null);
  assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(res.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.match(res.headers.get("permissions-policy"), /camera=\(\)/);
  const csp = res.headers.get("content-security-policy");
  for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "script-src 'self'"]) assert.ok(csp.includes(d), d);
});

test("security: /admin redirects into the hash-routed admin view", async () => {
  for (const path of ["/admin", "/admin/upload"]) {
    const res = await rawFetch(path);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), `/#${path}`);
  }
});

test("security: the shell links nowhere to admin", async () => {
  const html = await (await rawFetch("/")).text();
  assert.doesNotMatch(html, /href="#\/admin"/);
});

test("security: sessions — exchange, use, renew, reject forgeries", async () => {
  const anon = await rawFetch("/api/auth/session", { method: "POST" });
  assert.equal(anon.status, 401);
  const bad = await api("POST", "/api/auth/session", { token: "nope" });
  assert.equal(bad.status, 401);

  const res = await api("POST", "/api/auth/session", { token: TOKEN });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  const { token, expiresAt } = await res.json();
  assert.match(token, /^sess\.\d{13}\.\d{13}\.[a-f0-9]{64}$/);
  assert.ok(!token.includes(TOKEN));
  assert.ok(expiresAt > Date.now() && expiresAt <= Date.now() + 30 * 60 * 1000 + 1000);

  assert.equal((await api("GET", "/api/auth/check", { token })).status, 200);
  const created = await createPost({ title: "via session" });
  assert.equal(created.status, 201);
  const viaSession = await api("POST", "/api/posts", { token, body: { title: "s", content: "c" } });
  assert.equal(viaSession.status, 201);

  const renewed = await (await api("POST", "/api/auth/session", { token })).json();
  assert.equal(renewed.token.split(".")[1], token.split(".")[1], "renewal keeps the original issue time");

  const [, issued, expires, mac] = token.split(".");
  const tampered = `sess.${issued}.${Number(expires) + 60_000}.${mac}`;
  assert.equal((await api("POST", "/api/posts", { token: tampered, body: { title: "x", content: "y" } })).status, 401);
  const expired = `sess.${Date.now() - 3_600_000}.${Date.now() - 1000}.${"0".repeat(64)}`;
  assert.equal((await api("GET", "/api/auth/check", { token: expired })).status, 401);
});

test("security: no response ever contains the admin token", async () => {
  const draft = await (await createPost({ title: "token sweep", status: "draft" })).json();
  const paths = [
    "/", "/index.html", "/admin", "/feed.xml", "/health", "/js/config.js", "/js/auth.js",
    "/api/posts", "/api/posts?status=all", "/api/counts", "/api/posts/summary",
    `/api/posts/${draft.post.postId}`, "/api/nope", "/api/analytics/summary",
  ];
  for (const path of paths) {
    for (const token of [undefined, TOKEN, "wrong-token"]) {
      const res = await rawFetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const text = await res.text();
      const headers = JSON.stringify([...res.headers]);
      assert.ok(!text.includes(TOKEN) && !headers.includes(TOKEN), `${path} leaked the token (auth: ${!!token})`);
    }
  }
  for (const body of ["{bad", JSON.stringify({ title: "x", content: "y" })]) {
    const res = await rawFetch("/api/posts", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer wrong" }, body });
    assert.ok(!(await res.text()).includes(TOKEN));
  }
});
