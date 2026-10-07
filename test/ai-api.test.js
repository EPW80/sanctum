const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const mongoose = require("mongoose");
const { fingerprint } = require("../lib/ai-quality");
const PORT = 6500 + process.pid % 500, BASE = `http://127.0.0.1:${PORT}`, DB = `sanctum_ai_test_${process.pid}`;
const uri = `mongodb://127.0.0.1:27017/${DB}`, TOKEN = "test-ai-token";
const runId = "ai_" + "a".repeat(32);
const draft = { title: "A quiet start", category: "note", content: "Keep looking.", tags: ["morning"] };
let proc, savedId;
async function request(method, path, body, auth = true) {
  const response = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${TOKEN}` } : {}) }, body: body === undefined || method === "GET" ? undefined : JSON.stringify(body) });
  return { status: response.status, data: await response.json() };
}
before(async () => {
  proc = spawn("node", ["server.js"], { env: { ...process.env, PORT: String(PORT), NODE_ENV: "test", AUTH_TOKEN: TOKEN, MONGODB_URI: uri, AI_ENABLED: "false", OPENAI_API_KEY: "", STRIPE_SECRET_KEY: "" }, stdio: "ignore" });
  const deadline = Date.now() + 15000;
  while (true) {
    try { if ((await (await fetch(BASE + "/health")).json()).status === "ok") break; } catch {}
    if (Date.now() > deadline) throw new Error("server not ready");
    await new Promise((r) => setTimeout(r, 150));
  }
  await mongoose.connect(uri);
  await mongoose.connection.collection("airuns").insertOne({ runId, status: "passed", draft, evaluation: { passed: true, issues: [] }, fingerprint: fingerprint(draft) });
});
after(async () => { proc?.kill(); if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
test("AI endpoints require auth and drafting is explicitly opt-in", async () => {
  for (const [method, path] of [["GET", "/api/ai/runs"], ["GET", `/api/ai/runs/${runId}`], ["POST", "/api/ai/draft"], ["POST", "/api/ai/evaluate"]]) assert.equal((await request(method, path, {}, false)).status, 401);
  assert.equal((await request("POST", "/api/ai/draft", { prompt: "hello" })).status, 503);
  assert.equal((await request("GET", `/api/ai/runs/${runId}`)).status, 200);
});
test("publishing requires the exact evaluated text; saving draft remains possible", async () => {
  assert.equal((await request("POST", "/api/posts", { ...draft, content: "Unevaluated", aiRunId: runId })).status, 422);
  assert.equal((await request("POST", "/api/posts", { ...draft, aiRunId: "fake" })).status, 400);
  const created = await request("POST", "/api/posts", { ...draft, status: "draft", aiRunId: runId });
  assert.equal(created.status, 201); savedId = created.data.post.postId;
  assert.equal((await request("PUT", `/api/posts/${savedId}`, { status: "published" })).status, 200);
});
test("stored AI provenance cannot be cleared to bypass checks", async () => {
  const edited = await request("PUT", `/api/posts/${savedId}`, { content: "Unsupported change", aiRunId: null });
  assert.equal(edited.status, 422);
  const stored = await request("GET", `/api/posts/${savedId}`);
  assert.equal(stored.data.post.content, draft.content);
  assert.equal((await request("PUT", `/api/posts/${savedId}`, { status: "draft", content: "Editing is allowed in a draft" })).status, 200);
  assert.equal((await request("PUT", `/api/posts/${savedId}`, { status: "published", publishAt: "2030-01-01T00:00:00.000Z" })).status, 422);
});
test("publication rejects withdrawn or edited source passages", async () => {
  const source = await request("POST", "/api/posts", { title: "Source", content: "A small careful beginning.", category: "note" });
  const sourceId = source.data.post.postId;
  const citedRun = "ai_" + "e".repeat(32);
  await mongoose.connection.collection("airuns").insertOne({ runId: citedRun, status: "passed", evaluation: { passed: true }, fingerprint: fingerprint(draft),
    draft: { ...draft, citations: [{ chunkId: "source", quote: "A small careful beginning." }] }, sources: [{ chunkId: "source", postId: sourceId, text: "A small careful beginning." }] });
  assert.equal((await request("POST", "/api/posts", { ...draft, aiRunId: citedRun })).status, 201);
  await request("PUT", `/api/posts/${sourceId}`, { status: "draft" });
  assert.equal((await request("POST", "/api/posts", { ...draft, aiRunId: citedRun })).status, 422);
  await request("PUT", `/api/posts/${sourceId}`, { status: "published", content: "Changed passage." });
  assert.equal((await request("POST", "/api/posts", { ...draft, aiRunId: citedRun })).status, 422);
});
