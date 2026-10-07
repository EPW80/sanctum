const crypto = require("node:crypto");
const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

function chunkPosts(posts) {
  return posts.flatMap((p) => {
    const chunks = [];
    for (let start = 0; start < p.content.length; start += 700) {
      const text = p.content.slice(start, start + 900);
      const chunkId = crypto.createHash("sha256").update(`${p.postId}:${p.title}:${start}:${text}`).digest("hex").slice(0, 24);
      chunks.push({ chunkId, postId: p.postId, title: p.title, text, href: `#/post/${p.postId}` });
    }
    return chunks;
  });
}
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}
function rankChunks(chunks, query, queryVector, vectors = new Map()) {
  const terms = [...new Set(words(query))];
  const docs = chunks.map((c) => words(`${c.title} ${c.text}`));
  const average = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
  const frequency = new Map(terms.map((t) => [t, docs.filter((d) => d.includes(t)).length]));
  const lexical = chunks.map((c, i) => ({ c, score: terms.reduce((score, t) => {
    const tf = docs[i].filter((w) => w === t).length;
    const df = frequency.get(t);
    const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
    return score + idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * docs[i].length / (average || 1)));
  }, 0) })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  const semantic = queryVector ? chunks.filter((c) => vectors.has(c.chunkId)).map((c) => ({ c, score: cosine(queryVector, vectors.get(c.chunkId)) })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score) : [];
  const fusion = new Map();
  for (const ranking of [lexical, semantic]) ranking.forEach(({ c }, i) => fusion.set(c.chunkId, (fusion.get(c.chunkId) || 0) + 1 / (60 + i + 1)));
  return chunks.filter((c) => fusion.has(c.chunkId)).sort((a, b) => fusion.get(b.chunkId) - fusion.get(a.chunkId));
}
function createRetriever({ Post, Embedding, publicFilter, provider, embeddingModel, trace }) {
  let corpus;
  const vectors = new Map();
  return async function search(query) {
    if (typeof query !== "string" || query.length > 500 || !query.trim()) throw new Error("Invalid search query.");
    if (!corpus) {
      // Bounded archive window keeps memory and cold-start costs predictable.
      const posts = await Post.find(publicFilter()).sort({ createdAt: -1 }).limit(100).select("postId title content").maxTimeMS(5000).lean();
      corpus = chunkPosts(posts).slice(0, 500);
    }
    let queryVector;
    if (embeddingModel && corpus.length) {
      try {
        // Embed the best keyword candidates; retain semantic recall from cached chunks.
        const cached = await Embedding.find({ model: embeddingModel, chunkId: { $in: corpus.map((c) => c.chunkId) } }).lean();
        cached.forEach((c) => vectors.set(c.chunkId, c.vector));
        const candidates = rankChunks(corpus, query).slice(0, 8);
        if (!candidates.length) candidates.push(...corpus.slice(0, 8));
        const missing = candidates.filter((c) => !vectors.has(c.chunkId));
        const embedded = await provider.embed([query, ...missing.map((c) => `${c.title}\n${c.text}`)], embeddingModel);
        queryVector = embedded[0];
        if (missing.length) await Embedding.bulkWrite(missing.map((c, i) => {
          vectors.set(c.chunkId, embedded[i + 1]);
          return { updateOne: { filter: { chunkId: c.chunkId, model: embeddingModel }, update: { $set: { vector: embedded[i + 1], expiresAt: new Date(Date.now() + 30 * 86400000) } }, upsert: true } };
        }));
        trace.push({ stage: "retrieval", mode: "hybrid", chunks: corpus.length });
      } catch {
        queryVector = undefined;
        trace.push({ stage: "retrieval", mode: "keyword", fallback: "Embeddings unavailable or over budget" });
      }
    } else trace.push({ stage: "retrieval", mode: "keyword", chunks: corpus.length });
    const ranked = rankChunks(corpus, query, queryVector, vectors);
    // With no match, recent passages still provide tone; never invent sources.
    return (ranked.length ? ranked : corpus).slice(0, 4);
  };
}
module.exports = { chunkPosts, cosine, rankChunks, createRetriever };
