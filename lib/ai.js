const mongoose = require("mongoose");
const crypto = require("node:crypto");
const { AIError, createProvider } = require("./ai-provider");
const { runAgent, assess } = require("./ai-agent");
const { createRetriever } = require("./ai-retrieval");
const { evaluateDraft, fingerprint } = require("./ai-quality");

const enabled = process.env.AI_ENABLED === "true" && !!process.env.OPENAI_API_KEY && !!process.env.OPENAI_MODEL;
const Run = mongoose.model("AIRun", new mongoose.Schema({
  runId: { type: String, unique: true, required: true }, parentRunId: String,
  status: String, prompt: String, model: String, draft: mongoose.Schema.Types.Mixed,
  sources: [mongoose.Schema.Types.Mixed], evaluation: mongoose.Schema.Types.Mixed,
  trace: [mongoose.Schema.Types.Mixed], usage: mongoose.Schema.Types.Mixed,
  fingerprint: String, error: String, elapsedMs: Number, estimatedCostUsd: Number,
}, { timestamps: true, bufferCommands: false }));
const Embedding = mongoose.model("AIEmbedding", new mongoose.Schema({
  chunkId: String, model: String, vector: [Number], expiresAt: Date,
}, { bufferCommands: false }));
Embedding.schema.index({ model: 1, chunkId: 1 }, { unique: true });
Embedding.schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
Run.schema.index({ createdAt: -1 });

function cost(usage) {
  const rates = [process.env.AI_INPUT_USD_PER_MILLION, process.env.AI_OUTPUT_USD_PER_MILLION, process.env.AI_EMBEDDING_USD_PER_MILLION || "0"].map(Number);
  if (!process.env.AI_INPUT_USD_PER_MILLION || !process.env.AI_OUTPUT_USD_PER_MILLION || rates.some((r) => !Number.isFinite(r) || r < 0) || (usage.embeddingTokens && !process.env.AI_EMBEDDING_USD_PER_MILLION)) return null;
  return (usage.inputTokens * rates[0] + usage.outputTokens * rates[1] + usage.embeddingTokens * rates[2]) / 1e6;
}
function validRunId(id) { return typeof id === "string" && /^ai_[a-f0-9]{32}$/.test(id); }

function mount(app, { Post, categories, publicFilter, requireAuth, limiter }) {
  let active = false;
  const unavailable = (req, res, next) => enabled ? next() : res.status(503).json({ error: "AI drafting is not configured." });
  const execute = (editing) => async (req, res) => {
    if (active) return res.status(429).json({ error: "An AI run is already active. Try again shortly." });
    const prompt = req.body?.prompt;
    if (!editing && (typeof prompt !== "string" || !prompt.trim() || prompt.length > 2000)) return res.status(400).json({ error: "Use a prompt of 1–2000 characters." });
    let parent, draft;
    if (editing) {
      if (!validRunId(req.body?.runId)) return res.status(400).json({ error: "Invalid AI run." });
      parent = await Run.findOne({ runId: req.body.runId }).lean();
      if (!parent?.draft) return res.status(404).json({ error: "Draft run not found." });
      draft = { ...req.body.draft, citations: parent.draft.citations };
      const shape = evaluateDraft(draft, parent.sources || [], categories);
      if (!shape.passed) return res.status(400).json({ error: shape.issues.join(" ") });
    }
    // No await between the concurrency check and lock acquisition.
    if (active) return res.status(429).json({ error: "An AI run is already active." });
    active = true;
    const started = Date.now();
    const provider = createProvider({ apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL });
    let run;
    try {
      run = await Run.create({ runId: `ai_${crypto.randomBytes(16).toString("hex")}`, parentRunId: parent?.runId,
        status: "running", prompt: parent?.prompt || prompt.trim(), model: process.env.OPENAI_MODEL });
      const checkpoint = async (data) => { Object.assign(run, data, { usage: { ...provider.usage } }); await run.save(); };
      let result;
      if (editing) {
        const sources = [];
        for (const source of parent.sources || []) {
          const post = await Post.findOne({ postId: source.postId, ...publicFilter() }).select("content").lean();
          if (post?.content.includes(source.text)) sources.push(source);
        }
        const trace = [];
        const evaluation = await assess({ draft, sources, categories, provider, prompt: parent.prompt, searched: true, trace });
        result = { draft, sources, trace, evaluation, status: evaluation.passed ? "passed" : "blocked", fingerprint: evaluation.passed ? fingerprint(draft) : null };
      } else {
        const retrievalTrace = [];
        const search = createRetriever({ Post, Embedding, publicFilter, provider, embeddingModel: process.env.AI_EMBEDDING_MODEL, trace: retrievalTrace });
        result = await runAgent({ prompt: run.prompt, categories, provider, checkpoint, search: async (query, trace) => {
          const found = await search(query); trace.push(...retrievalTrace.splice(0)); return found;
        } });
      }
      await checkpoint({ ...result, elapsedMs: Date.now() - started, estimatedCostUsd: cost(provider.usage) });
      console.info(JSON.stringify({ event: "ai_run", runId: run.runId, status: run.status, usage: provider.usage, elapsedMs: run.elapsedMs }));
      res.status(201).json({ run });
    } catch (err) {
      const message = err instanceof AIError ? err.message : "AI run failed. Your saved posts are unchanged.";
      if (run) {
        run.status = "failed"; run.error = message; run.usage = { ...provider.usage }; run.elapsedMs = Date.now() - started;
        run.estimatedCostUsd = cost(provider.usage);
        await run.save().catch(() => {});
        console.info(JSON.stringify({ event: "ai_run", runId: run.runId, status: "failed", usage: provider.usage, elapsedMs: run.elapsedMs }));
      }
      res.status(err instanceof AIError ? err.status : 500).json({ error: message, runId: run?.runId });
    } finally { active = false; }
  };
  app.get("/api/ai/runs", requireAuth, async (req, res) => {
    try { res.json({ runs: await Run.find().sort({ createdAt: -1 }).limit(20).select("runId status draft.title usage elapsedMs estimatedCostUsd createdAt").lean() }); }
    catch { res.status(503).json({ error: "AI history unavailable." }); }
  });
  app.get("/api/ai/runs/:runId", requireAuth, async (req, res) => {
    if (!validRunId(req.params.runId)) return res.status(400).json({ error: "Invalid AI run." });
    try {
      const run = await Run.findOne({ runId: req.params.runId }).lean();
      if (!run) return res.status(404).json({ error: "Run not found." });
      res.json({ run });
    } catch { res.status(503).json({ error: "AI history unavailable." }); }
  });
  // Catch async setup failures too (Express 4 does not handle rejected handlers).
  const safe = (handler) => (req, res) => handler(req, res).catch(() => res.status(503).json({ error: "AI storage unavailable." }));
  app.post("/api/ai/draft", requireAuth, limiter, unavailable, safe(execute(false)));
  app.post("/api/ai/evaluate", requireAuth, limiter, unavailable, safe(execute(true)));
}

async function checkPublication(draft, runId, archive) {
  if (!runId) return;
  if (!validRunId(runId)) throw new AIError("Invalid AI run.", 400);
  const run = await Run.findOne({ runId }).lean();
  if (!run) throw new AIError("AI draft run not found.", 400);
  if (draft.status === "draft") return;
  if (run.status !== "passed" || !run.evaluation?.passed || run.fingerprint !== fingerprint(draft)) throw new AIError("This AI draft must pass evaluation before publishing. Run checks on the current text or save as draft.", 422);
  if (archive) for (const citation of run.draft?.citations || []) {
    const source = run.sources?.find((s) => s.chunkId === citation.chunkId);
    const post = source && await archive.Post.findOne({ postId: source.postId, ...archive.publicFilter() }).select("content").lean();
    if (!post?.content.includes(source.text)) throw new AIError("An AI source changed or is no longer public. Check the draft again before publishing.", 422);
  }
}
module.exports = { enabled, mount, checkPublication, Run, Embedding };
