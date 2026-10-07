// Optional bounded vector backfill. Preview is free; --write explicitly spends
// embedding tokens. Read only published posts; never upload media or drafts.
require("dotenv").config();
const mongoose = require("mongoose");
const { chunkPosts } = require("../lib/ai-retrieval");
const { createProvider } = require("../lib/ai-provider");
const { Embedding } = require("../lib/ai");

async function main() {
  const embeddingModel = process.env.AI_EMBEDDING_MODEL;
  if (!embeddingModel) throw new Error("Set AI_EMBEDDING_MODEL first.");
  await mongoose.connect(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/sanctum");
  const posts = await mongoose.connection.collection("posts").find({ status: { $ne: "draft" }, $or: [{ publishAt: null }, { publishAt: { $lte: new Date() } }] }, { projection: { postId: 1, title: 1, content: 1 } }).sort({ createdAt: -1 }).limit(100).toArray();
  const corpus = chunkPosts(posts).slice(0, 500);
  const cached = await Embedding.find({ model: embeddingModel, chunkId: { $in: corpus.map((c) => c.chunkId) } }).select("chunkId").lean();
  const ids = new Set(cached.map((c) => c.chunkId));
  const missing = corpus.filter((c) => !ids.has(c.chunkId));
  console.info(JSON.stringify({ posts: posts.length, chunks: corpus.length, missing: missing.length, mode: process.argv.includes("--write") ? "write" : "preview" }));
  if (!process.argv.includes("--write")) return;
  if (!process.env.OPENAI_API_KEY) throw new Error("Set OPENAI_API_KEY first.");
  const tokenBudget = Number(process.env.AI_INDEX_TOKEN_BUDGET || 200000);
  if (!Number.isInteger(tokenBudget) || tokenBudget < 7000 || tokenBudget > 1000000) throw new Error("AI_INDEX_TOKEN_BUDGET must be 7000–1000000.");
  const provider = createProvider({ apiKey: process.env.OPENAI_API_KEY, tokenBudget, timeoutMs: 600000 });
  await Embedding.init();
  for (let offset = 0; offset < missing.length; offset += 8) {
    const batch = missing.slice(offset, offset + 8);
    const vectors = await provider.embed(batch.map((c) => `${c.title}\n${c.text}`), embeddingModel);
    await Embedding.bulkWrite(batch.map((c, i) => ({ updateOne: { filter: { model: embeddingModel, chunkId: c.chunkId }, update: { $set: { vector: vectors[i], expiresAt: new Date(Date.now() + 30 * 86400000) } }, upsert: true } })));
  }
  console.info(JSON.stringify({ indexed: missing.length, usage: provider.usage }));
}
main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
