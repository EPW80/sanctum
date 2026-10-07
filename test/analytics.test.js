const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeSource, range, increment, record, Traffic, Reactions } = require("../lib/analytics");

test("referrers accept hostnames only and collapse same-site traffic", () => {
  assert.equal(normalizeSource(undefined, "sanctum.test"), "direct / internal");
  assert.equal(normalizeSource("SANCTUM.TEST.", "sanctum.test"), "direct / internal");
  assert.equal(normalizeSource("NEWS.EXAMPLE", "sanctum.test"), "news.example");
  assert.equal(normalizeSource("192.0.2.1", "sanctum.test"), "direct / internal");
  for (const input of [null, {}, "https://news.example/path?secret=yes", "news.example:443", "a..b", "-bad.example", "a".repeat(254)]) {
    assert.throws(() => normalizeSource(input, "sanctum.test"));
  }
});

test("UTC ranges include today across year boundaries", () => {
  const result = range(7, new Date("2026-01-01T23:59:59Z"));
  assert.equal(result.start.toISOString(), "2025-12-26T00:00:00.000Z");
  assert.equal(result.end.toISOString(), "2026-01-02T00:00:00.000Z");
});

test("unique dimensions and TTL indexes are present, without visitor metadata", () => {
  for (const model of [Traffic, Reactions]) {
    const indexes = model.schema.indexes();
    assert.ok(indexes.some(([keys, options]) => keys.day === 1 && options.unique));
    assert.ok(indexes.some(([keys, options]) => keys.expiresAt === 1 && options.expireAfterSeconds === 0));
    for (const key of ["ip", "userAgent", "visitorId", "sessionId", "referrerUrl"]) assert.equal(model.schema.path(key), undefined);
  }
});

test("initial aggregate race retries increment without inserting twice", async () => {
  const calls = [];
  await increment({ async updateOne(...args) {
    calls.push(args);
    if (calls.length === 1) throw Object.assign(new Error(), { code: 11000 });
  } }, { page: "board", source: "direct / internal" }, new Date("2026-10-06T12:00:00Z"));
  assert.equal(calls.length, 2);
  assert.equal(calls[0][1].$setOnInsert.expiresAt.toISOString(), "2027-01-04T00:00:00.000Z");
  assert.deepEqual(calls[1][1], { $inc: { count: 1 } });
});

test("aggregate failure is isolated and logs no error payload", async () => {
  const original = console.error;
  const logs = [];
  console.error = (...args) => logs.push(args);
  try {
    await record({ async updateOne() { throw new Error("private metadata"); } }, { page: "board" });
    assert.deepEqual(logs, [["Analytics aggregate write failed"]]);
  } finally { console.error = original; }
});

test("navigation only records current successful visits once, excluding owners", async () => {
  const { createNavigationTracker } = await import("../public/js/analytics-state.js");
  const tracker = createNavigationTracker();
  const initial = tracker.begin("board");
  const filter = tracker.begin("board");
  assert.equal(tracker.complete(initial), false);
  assert.equal(tracker.complete(filter), true);
  assert.equal(tracker.complete(tracker.begin("board")), false);
  const stale = tracker.begin("post_a");
  const current = tracker.begin("post_b");
  assert.equal(tracker.isCurrent(stale), false);
  assert.equal(tracker.complete(stale), false);
  assert.equal(tracker.complete(current), true);
  assert.equal(tracker.complete(tracker.begin("board")), true);
  const owner = tracker.begin("post_a", true);
  assert.equal(tracker.complete(owner), false);
  assert.equal(tracker.complete(tracker.begin("post_b"), true), false);
});
