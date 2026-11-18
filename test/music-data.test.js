const { test, before } = require("node:test");
const assert = require("node:assert/strict");
let music;
before(async () => { music = await import("../public/js/music-data.js"); });

test("track summaries and legacy attachments normalize to the same queue", () => {
  const audio = [{ id: "a", type: "audio/mpeg", url: "/api/media/a" }, { id: "b", type: "audio/ogg", url: "/api/media/b" }];
  const post = { postId: "post_a", title: "Session" };
  const legacy = music.tracksForPost({ ...post, media: [{ id: "c", type: "image/png", url: "/cover" }, ...audio] });
  const summary = music.tracksForPost({ ...post, artwork: "/cover", audio });
  assert.deepEqual(legacy, summary);
  assert.deepEqual(legacy.map((t) => [t.key, t.title, t.artist]), [["post_a:a", "Session · 1", "sanctum"], ["post_a:b", "Session · 2", "sanctum"]]);
  assert.deepEqual(music.tracksForPost({ ...post, media: [{ type: "audio/wav" }] }), []);
  assert.deepEqual(music.tracksForPost(post), []);
});

test("queue navigation stops at either boundary and never wraps", () => {
  assert.equal(music.queueStep(0, -1, 2), null);
  assert.equal(music.queueStep(0, 1, 2), 1);
  assert.equal(music.queueStep(1, 1, 2), null);
  assert.equal(music.queueStep(1, -1, 2), 0);
  assert.equal(music.queueStep(-1, 1, 0), null);
});

test("old filtered root links select Archive while root selects Discover", () => {
  assert.equal(music.collectionFromHash("#/"), "discover");
  assert.equal(music.collectionFromHash("#/?category=poem&q=rain"), "archive");
  assert.equal(music.collectionFromHash("#/tracks?q=rain"), "tracks");
  assert.equal(music.collectionFromHash("#/archive?tag=music"), "archive");
});

test("waveforms measure actual signal peaks, including negative samples", () => {
  assert.deepEqual(music.waveformPeaks(new Float32Array([0, -.8, .3, -.2, 1, .4, 0, -.1]), 4), [.8, .3, 1, .1]);
  assert.deepEqual(music.waveformPeaks(new Float32Array()), []);
  assert.equal(music.waveformPeaks(new Float32Array([.25])).length, 128);
});
