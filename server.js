require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

// === Security Middleware ===
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:3000",
  }),
);
app.use(express.json({ limit: "50mb" }));

// Security headers
app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data:",
      "media-src 'self' data:",
      "connect-src 'self'",
    ].join("; "),
  );
  next();
});

// Rate limiting: general
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "too many requests — try again later" },
});
app.use("/api/", generalLimiter);

// Rate limiting: stricter for writes/deletes
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "too many write requests — try again later" },
});

const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "too many requests — try again later" },
});

app.use(express.static(path.join(__dirname, "public")));

// === Hash Validation Middleware ===
function validateHash(req, res, next) {
  if (!/^[a-f0-9]{64}$/.test(req.params.hash)) {
    return res.status(400).json({ error: "invalid vault hash" });
  }
  next();
}

function validateId(paramName) {
  return (req, res, next) => {
    if (!/^(entry|media)_\d{10,15}_[a-z0-9]{4,8}$/.test(req.params[paramName])) {
      return res.status(400).json({ error: `invalid ${paramName}` });
    }
    next();
  };
}

// === MongoDB Connection with Retry ===
let dbReady = false;

async function connectWithRetry(retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      await mongoose.connect(
        process.env.MONGODB_URI || "mongodb://localhost:27017/sanctum",
      );
      dbReady = true;
      console.log("Connected to MongoDB");
      return;
    } catch (err) {
      console.error(
        `MongoDB connection attempt ${i + 1}/${retries} failed:`,
        err.message,
      );
      if (i < retries - 1)
        await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  console.error("Could not connect to MongoDB after retries");
}
connectWithRetry();

mongoose.connection.on("disconnected", () => {
  dbReady = false;
});
mongoose.connection.on("reconnected", () => {
  dbReady = true;
});

// === Health Check ===
app.get("/health", (req, res) => {
  res.json({
    status: dbReady ? "ok" : "degraded",
    db: dbReady ? "connected" : "disconnected",
    uptime: process.uptime(),
  });
});

// === Schema ===
const vaultSchema = new mongoose.Schema({
  hash: { type: String, required: true, unique: true, index: true },
  data: { type: String, required: true },
  name: { type: String, default: "" },
  updatedAt: { type: Date, default: Date.now },
});
const Vault = mongoose.model("Vault", vaultSchema);

const mediaSchema = new mongoose.Schema({
  hash: { type: String, required: true, index: true },
  mediaId: { type: String, required: true },
  data: { type: String, required: true },
  updatedAt: { type: Date, default: Date.now },
});
mediaSchema.index({ hash: 1, mediaId: 1 }, { unique: true });
const Media = mongoose.model("Media", mediaSchema);

const publicPostSchema = new mongoose.Schema({
  postId: { type: String, required: true, unique: true, index: true },
  ownerHash: { type: String, required: true, index: true },
  title: { type: String, default: "" },
  category: { type: String, default: "note" },
  content: { type: String, default: "" },
  media: [String],
  publishedAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
const PublicPost = mongoose.model("PublicPost", publicPostSchema);

const publicMediaSchema = new mongoose.Schema({
  postId: { type: String, required: true, index: true },
  mediaId: { type: String, required: true },
  data: { type: String, required: true },
});
publicMediaSchema.index({ postId: 1, mediaId: 1 }, { unique: true });
const PublicMedia = mongoose.model("PublicMedia", publicMediaSchema);

function computeOwnerHash(vaultHash) {
  return crypto
    .createHash("sha256")
    .update(vaultHash + "sanctum-public")
    .digest("hex");
}

// === Routes ===

// Check if a vault exists
app.get("/api/vault/:hash", validateHash, async (req, res) => {
  try {
    const vault = await Vault.findOne(
      { hash: req.params.hash },
      "hash name updatedAt",
    );
    if (!vault) return res.status(404).json({ exists: false });
    res.json({ exists: true, name: vault.name, updatedAt: vault.updatedAt });
  } catch (err) {
    console.error("Vault check error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Get encrypted data
app.get("/api/vault/:hash/data", validateHash, async (req, res) => {
  try {
    const vault = await Vault.findOne(
      { hash: req.params.hash },
      "data name updatedAt",
    );
    if (!vault) return res.status(404).json({ error: "vault not found" });
    res.json({
      data: vault.data,
      name: vault.name,
      updatedAt: vault.updatedAt,
    });
  } catch (err) {
    console.error("Vault data error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Create or update vault
app.put("/api/vault/:hash", validateHash, writeLimiter, async (req, res) => {
  try {
    const { data, name } = req.body;
    if (!data || typeof data !== "string") {
      return res.status(400).json({ error: "data must be a string" });
    }
    if (data.length > 50 * 1024 * 1024) {
      return res.status(400).json({ error: "data exceeds maximum size" });
    }
    const vault = await Vault.findOneAndUpdate(
      { hash: req.params.hash },
      { data, name: name || "", updatedAt: new Date() },
      { upsert: true, new: true },
    );
    res.json({ ok: true, updatedAt: vault.updatedAt });
  } catch (err) {
    console.error("Vault save error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Delete vault
app.delete("/api/vault/:hash", validateHash, writeLimiter, async (req, res) => {
  try {
    const hash = req.params.hash;
    const ownerHash = computeOwnerHash(hash);
    const posts = await PublicPost.find({ ownerHash }, "postId");
    const postIds = posts.map((p) => p.postId);
    await Promise.all([
      Vault.deleteOne({ hash }),
      Media.deleteMany({ hash }),
      PublicPost.deleteMany({ ownerHash }),
      postIds.length > 0
        ? PublicMedia.deleteMany({ postId: { $in: postIds } })
        : Promise.resolve(),
    ]);
    res.json({ ok: true });
  } catch (err) {
    console.error("Vault delete error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// === Media Routes ===

// Save media item
app.put(
  "/api/vault/:hash/media/:mediaId",
  validateHash,
  validateId("mediaId"),
  writeLimiter,
  async (req, res) => {
    try {
      const { data } = req.body;
      if (!data || typeof data !== "string") {
        return res.status(400).json({ error: "data must be a string" });
      }
      if (data.length > 50 * 1024 * 1024) {
        return res.status(400).json({ error: "data exceeds maximum size" });
      }
      await Media.findOneAndUpdate(
        { hash: req.params.hash, mediaId: req.params.mediaId },
        { data, updatedAt: new Date() },
        { upsert: true },
      );
      res.json({ ok: true });
    } catch (err) {
      console.error("Media save error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// Get media item
app.get("/api/vault/:hash/media/:mediaId", validateHash, validateId("mediaId"), async (req, res) => {
  try {
    const item = await Media.findOne(
      { hash: req.params.hash, mediaId: req.params.mediaId },
      "data",
    );
    if (!item) return res.status(404).json({ error: "media not found" });
    res.json({ data: item.data });
  } catch (err) {
    console.error("Media get error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Delete media item
app.delete(
  "/api/vault/:hash/media/:mediaId",
  validateHash,
  validateId("mediaId"),
  writeLimiter,
  async (req, res) => {
    try {
      await Media.deleteOne({
        hash: req.params.hash,
        mediaId: req.params.mediaId,
      });
      res.json({ ok: true });
    } catch (err) {
      console.error("Media delete error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// List media IDs
app.get("/api/vault/:hash/media", validateHash, async (req, res) => {
  try {
    const items = await Media.find({ hash: req.params.hash }, "mediaId");
    res.json({ ids: items.map((i) => i.mediaId) });
  } catch (err) {
    console.error("Media list error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Delete all media for vault
app.delete(
  "/api/vault/:hash/media",
  validateHash,
  writeLimiter,
  async (req, res) => {
    try {
      await Media.deleteMany({ hash: req.params.hash });
      res.json({ ok: true });
    } catch (err) {
      console.error("Media delete-all error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// === Publish Routes ===

// Publish (create) a post
app.post(
  "/api/vault/:hash/publish/:entryId",
  validateHash,
  validateId("entryId"),
  writeLimiter,
  async (req, res) => {
    try {
      const ownerHash = computeOwnerHash(req.params.hash);
      const { title, category, content, media } = req.body;
      const existing = await PublicPost.findOne({ postId: req.params.entryId });
      if (existing && existing.ownerHash !== ownerHash) {
        return res.status(403).json({ error: "forbidden" });
      }
      await PublicPost.findOneAndUpdate(
        { postId: req.params.entryId },
        {
          postId: req.params.entryId,
          ownerHash,
          title: title || "",
          category: category || "note",
          content: content || "",
          media: (media || []).map((m) => m.mediaId),
          updatedAt: new Date(),
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      for (const m of media || []) {
        await PublicMedia.findOneAndUpdate(
          { postId: req.params.entryId, mediaId: m.mediaId },
          { data: m.data },
          { upsert: true },
        );
      }
      res.json({ ok: true });
    } catch (err) {
      console.error("Publish error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// Update a published post
app.put(
  "/api/vault/:hash/publish/:entryId",
  validateHash,
  validateId("entryId"),
  writeLimiter,
  async (req, res) => {
    try {
      const ownerHash = computeOwnerHash(req.params.hash);
      const { title, category, content, media } = req.body;
      const existing = await PublicPost.findOne({ postId: req.params.entryId });
      if (existing && existing.ownerHash !== ownerHash) {
        return res.status(403).json({ error: "forbidden" });
      }
      await PublicPost.findOneAndUpdate(
        { postId: req.params.entryId },
        {
          postId: req.params.entryId,
          ownerHash,
          title: title || "",
          category: category || "note",
          content: content || "",
          media: (media || []).map((m) => m.mediaId),
          updatedAt: new Date(),
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      await PublicMedia.deleteMany({ postId: req.params.entryId });
      for (const m of media || []) {
        await PublicMedia.findOneAndUpdate(
          { postId: req.params.entryId, mediaId: m.mediaId },
          { data: m.data },
          { upsert: true },
        );
      }
      res.json({ ok: true });
    } catch (err) {
      console.error("Publish update error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// Unpublish a post
app.delete(
  "/api/vault/:hash/publish/:entryId",
  validateHash,
  validateId("entryId"),
  writeLimiter,
  async (req, res) => {
    try {
      const ownerHash = computeOwnerHash(req.params.hash);
      const post = await PublicPost.findOne({ postId: req.params.entryId });
      if (post && post.ownerHash !== ownerHash) {
        return res.status(403).json({ error: "forbidden" });
      }
      await PublicPost.deleteOne({ postId: req.params.entryId });
      await PublicMedia.deleteMany({ postId: req.params.entryId });
      res.json({ ok: true });
    } catch (err) {
      console.error("Unpublish error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// List published entry IDs for vault owner
app.get("/api/vault/:hash/published", validateHash, async (req, res) => {
  try {
    const ownerHash = computeOwnerHash(req.params.hash);
    const posts = await PublicPost.find({ ownerHash }, "postId");
    res.json({ ids: posts.map((p) => p.postId) });
  } catch (err) {
    console.error("Published list error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// === Public Read Routes ===

// List public posts (optional ?category= filter)
app.get("/api/public/posts", publicLimiter, async (req, res) => {
  try {
    const query = {};
    if (req.query.category) query.category = req.query.category;
    const posts = await PublicPost.find(query, "-ownerHash").sort({
      publishedAt: -1,
    });
    res.json({ posts });
  } catch (err) {
    console.error("Public posts error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Get single public post
app.get("/api/public/posts/:postId", publicLimiter, validateId("postId"), async (req, res) => {
  try {
    const post = await PublicPost.findOne(
      { postId: req.params.postId },
      "-ownerHash",
    );
    if (!post) return res.status(404).json({ error: "not found" });
    res.json({ post });
  } catch (err) {
    console.error("Public post error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Get public media item
app.get(
  "/api/public/media/:postId/:mediaId",
  publicLimiter,
  validateId("postId"),
  validateId("mediaId"),
  async (req, res) => {
    try {
      const item = await PublicMedia.findOne({
        postId: req.params.postId,
        mediaId: req.params.mediaId,
      });
      if (!item) return res.status(404).json({ error: "not found" });
      res.json({ data: item.data });
    } catch (err) {
      console.error("Public media error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// Fallback: serve index.html
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Sanctum running on http://localhost:${PORT}`);
});
