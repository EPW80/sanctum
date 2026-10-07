// Responses API adapter. No prompts, provider errors, or credentials in logs.
class AIError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}
function createProvider({ apiKey, model, tokenBudget = 32000, timeoutMs = 90000, fetchImpl = fetch }) {
  const usage = { inputTokens: 0, outputTokens: 0, embeddingTokens: 0, requests: 0, retries: 0 };
  const deadline = Date.now() + timeoutMs;
  async function request(path, body) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new AIError("The AI run timed out. Your editor is unchanged.", 504);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(remaining, 30000));
      let retry = false;
      try {
        usage.requests++;
        const res = await fetchImpl(`https://api.openai.com/v1/${path}`, {
          method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(body), signal: controller.signal,
        });
        if (!res.ok) {
          retry = res.status === 429 || res.status >= 500;
          if (!retry || attempt === 1) throw new AIError("AI provider unavailable. Save your work as a draft and try again.");
          await res.body?.cancel();
        } else {
          const data = await res.json();
          if (path === "embeddings") usage.embeddingTokens += data.usage?.total_tokens || 0;
          else {
            usage.inputTokens += data.usage?.input_tokens || 0;
            usage.outputTokens += data.usage?.output_tokens || 0;
          }
          if (usage.inputTokens + usage.outputTokens + usage.embeddingTokens > tokenBudget) throw new AIError("AI token budget exceeded. Save as a draft and try a shorter prompt.", 422);
          return data;
        }
      } catch (err) {
        if (err instanceof AIError) throw err;
        throw new AIError("AI request failed or timed out. Your saved posts are unchanged.", 504);
      } finally { clearTimeout(timer); }
      if (retry) { usage.retries++; await new Promise((r) => setTimeout(r, 500)); }
    }
  }
  return {
    usage,
    async respond(input, options = {}) {
      // A conservative upper bound (UTF-8 bytes) reserves room before spending.
      const inputBound = Buffer.byteLength(JSON.stringify(input)) + Buffer.byteLength(JSON.stringify(options)) + 800;
      const available = tokenBudget - usage.inputTokens - usage.outputTokens - usage.embeddingTokens - inputBound;
      if (available < 512) throw new AIError("AI token budget exhausted. Try a shorter prompt.", 422);
      const response = await request("responses", { model, store: false, input, max_output_tokens: Math.min(2200, available), ...options });
      if (response.status !== "completed") throw new AIError("AI returned an incomplete result. Save as a draft and try again.", 422);
      return response;
    },
    async embed(texts, embeddingModel) {
      const bound = Buffer.byteLength(JSON.stringify(texts));
      if (bound + usage.inputTokens + usage.outputTokens + usage.embeddingTokens > tokenBudget - 6000) throw new AIError("Embedding budget exceeded.", 422);
      const result = await request("embeddings", { model: embeddingModel, input: texts });
      const vectors = result.data?.sort((a, b) => a.index - b.index).map((x) => x.embedding);
      if (!vectors || vectors.length !== texts.length || vectors.some((v) => !Array.isArray(v) || !v.length || v.some((n) => !Number.isFinite(n)))) throw new AIError("Invalid embedding response.");
      return vectors;
    },
  };
}
function outputJson(response) {
  const text = (response.output || []).filter((i) => i.type === "message").flatMap((i) => i.content || []).filter((i) => i.type === "output_text").map((i) => i.text).join("");
  try { return JSON.parse(text); } catch { throw new AIError("AI did not return a valid draft. Try again.", 422); }
}
module.exports = { AIError, createProvider, outputJson };
