const { test } = require("node:test");
const assert = require("node:assert/strict");
const golden = require("./fixtures/ai-golden.json");
const { fingerprint, evaluateDraft } = require("../lib/ai-quality");
const { chunkPosts, rankChunks, cosine } = require("../lib/ai-retrieval");
const { runAgent, assess } = require("../lib/ai-agent");
const { createProvider, outputJson } = require("../lib/ai-provider");
const categories = ["note", "reflection"];
const sources = [{ chunkId: "chunk_a", postId: "post_a", title: "Morning", text: "A small careful beginning. Keep looking." }];
const draft = { title: "Beginning", category: "note", content: "Start slowly and keep looking.", tags: ["morning"], citations: [{ chunkId: "chunk_a", quote: "A small careful beginning." }] };
const message = (data) => ({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(data) }] }] });
const call = (name = "search_posts", args = { query: "morning" }) => ({ output: [{ type: "function_call", call_id: "call_1", name, arguments: JSON.stringify(args) }] });

for (const fixture of golden) test(`golden eval: ${fixture.name}`, () => {
  assert.equal(evaluateDraft({ ...draft, ...fixture.change }, sources, categories).passed, fixture.passed);
});
test("empty archive permits prompt-only draft but search remains required", () => {
  assert.equal(evaluateDraft({ ...draft, citations: [] }, [], categories).passed, true);
  assert.equal(evaluateDraft({ ...draft, citations: [] }, [], categories, false).passed, false);
});
test("publish fingerprints cover text, title, tags and category", () => {
  for (const update of [{ content: "Edited" }, { title: "Changed" }, { tags: ["other"] }, { category: "reflection" }]) assert.notEqual(fingerprint(draft), fingerprint({ ...draft, ...update }));
  assert.equal(fingerprint(draft), fingerprint({ ...draft, tags: [" MORNING "] }));
});
test("chunking has overlap, stable IDs, and content-sensitive invalidation", () => {
  const post = { postId: "p", title: "t", content: "x".repeat(1600) };
  const chunks = chunkPosts([post]);
  assert.equal(chunks[0].text.length, 900);
  assert.equal(chunks[0].text.slice(700), chunks[1].text.slice(0, 200));
  assert.deepEqual(chunks, chunkPosts([post]));
  assert.notEqual(chunks[0].chunkId, chunkPosts([{ ...post, content: "y" + post.content.slice(1) }])[0].chunkId);
  assert.notEqual(chunks[0].chunkId, chunkPosts([{ ...post, title: "Changed" }])[0].chunkId);
});
test("BM25 and vector fusion retrieve keyword and semantic sources", () => {
  const chunks = [{ chunkId: "a", title: "rain", text: "rain on the window" }, { chunkId: "b", title: "weather", text: "water from the sky" }, { chunkId: "c", title: "work", text: "software" }];
  assert.equal(rankChunks(chunks, "rain")[0].chunkId, "a");
  const hybrid = rankChunks(chunks, "rain", [1, 0], new Map([["b", [1, 0]], ["c", [0, 1]]]));
  assert.deepEqual(new Set(hybrid.map((c) => c.chunkId)), new Set(["a", "b"]));
  assert.equal(cosine([0, 0], [1, 0]), 0);
});
test("agent searches, checkpoints draft, and runs independent evaluator", async () => {
  const queue = [call(), message(draft), message({ grounded: true, followsPrompt: true, issues: [] })];
  const checkpoints = [], requests = [];
  const result = await runAgent({ prompt: "A slow beginning", categories, provider: { respond: async (input, options) => { requests.push({ input: structuredClone(input), options }); return queue.shift(); } }, search: async () => sources, checkpoint: async (s) => checkpoints.push(s.status) });
  assert.equal(result.status, "passed"); assert.equal(result.fingerprint, fingerprint(draft));
  assert.deepEqual(checkpoints, ["retrieving", "evaluating"]);
  assert.equal(requests[0].options.tool_choice.name, "search_posts");
  assert.ok(requests[1].input.some((i) => i.type === "function_call_output"));
  assert.equal(requests[2].options.text.format.name, "draft_review");
});
test("agent cannot skip search or execute a write tool", async () => {
  const skipped = await runAgent({ prompt: "hello", categories, provider: { respond: async () => message(draft) }, search: async () => sources, checkpoint: async () => {} });
  assert.equal(skipped.status, "blocked");
  await assert.rejects(runAgent({ prompt: "hello", categories, provider: { respond: async () => call("publish_post") }, search: async () => sources, checkpoint: async () => {} }), /unauthorized/);
});
test("turn loop is bounded even when the model keeps searching", async () => {
  let turns = 0;
  await assert.rejects(runAgent({ prompt: "hello", categories, provider: { respond: async () => { turns++; return call(); } }, search: async () => sources, checkpoint: async () => {} }), /turn limit/);
  assert.equal(turns, 4);
});
test("malformed model drafts cannot enter the editor", async () => {
  await assert.rejects(runAgent({ prompt: "hello", categories, provider: { respond: async () => message({ ...draft, tags: "invalid" }) }, search: async () => sources, checkpoint: async () => {} }), /malformed draft/);
});
test("semantic evaluator blocks unsupported facts and malformed results", async () => {
  const result = await assess({ draft, sources, categories, prompt: "hello", searched: true, trace: [], provider: { respond: async () => message({ grounded: false, followsPrompt: true, issues: ["Unsupported personal history."] }) } });
  assert.equal(result.passed, false);
  await assert.rejects(assess({ draft, sources, categories, prompt: "hello", searched: true, trace: [], provider: { respond: async () => message({ grounded: "yes", issues: [] }) } }), /Invalid evaluation/);
});
test("provider bounds retries and accounts for usage without storing responses", async () => {
  let attempts = 0;
  const provider = createProvider({ apiKey: "fake", model: "test", fetchImpl: async (url, opts) => {
    attempts++; assert.equal(JSON.parse(opts.body).store, false);
    if (attempts === 1) return new Response("", { status: 429 });
    return Response.json({ ...message(draft), usage: { input_tokens: 100, output_tokens: 80 } });
  } });
  assert.deepEqual(outputJson(await provider.respond([{ role: "user", content: "hello" }])), draft);
  assert.equal(provider.usage.retries, 1); assert.equal(provider.usage.inputTokens, 100);
  const exhausted = createProvider({ apiKey: "fake", model: "test", tokenBudget: 100, fetchImpl: () => { throw new Error("must not call"); } });
  await assert.rejects(exhausted.respond([]), /budget/);
});
test("provider fails closed on incomplete responses and non-retryable errors", async () => {
  const incomplete = createProvider({ apiKey: "fake", model: "test", fetchImpl: async () => Response.json({ status: "incomplete", output: [] }) });
  await assert.rejects(incomplete.respond([]), /incomplete/);
  let calls = 0;
  const denied = createProvider({ apiKey: "fake", model: "test", fetchImpl: async () => { calls++; return new Response("secret detail", { status: 401 }); } });
  await assert.rejects(denied.respond([]), /provider unavailable/); assert.equal(calls, 1);
});
