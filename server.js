require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

const app = express();
app.set("trust proxy", true);
const PORT = process.env.PORT || 3000;
const AUTH_TOKEN = process.env.AUTH_TOKEN;

const INDEX_HTML = fs.readFileSync(path.join(__dirname, "public", "index.html"), "utf-8");

// === Security Middleware ===
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:3000",
  }),
);

// Redirect HTTP → HTTPS in production (Railway sets x-forwarded-proto)
if (process.env.NODE_ENV === "production") {
  app.use((req, res, next) => {
    if (req.header("x-forwarded-proto") !== "https") {
      return res.redirect(301, `https://${req.header("host")}${req.url}`);
    }
    next();
  });
}

app.use(express.json({ limit: "50mb" }));

app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

function serveIndex(req, res) {
  const nonce = crypto.randomBytes(16).toString("base64url");
  const html = INDEX_HTML.replace("<script>", `<script nonce="${nonce}">`);
  res.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}'`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src https://fonts.gstatic.com",
      "img-src 'self' data:",
      "media-src 'self' data:",
      "connect-src 'self'",
    ].join("; "),
  );
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(html);
}

app.get("/", serveIndex);
app.get("/index.html", serveIndex);

// Rate limiting
const readLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many requests — try again later" },
});
app.use("/api/", readLimiter);

const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many write requests — try again later" },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many auth attempts — try again later" },
});

app.use(express.static(path.join(__dirname, "public")));

// === Auth Middleware ===
function requireAuth(req, res, next) {
  if (!AUTH_TOKEN) {
    return res.status(503).json({ error: "server not configured — AUTH_TOKEN missing" });
  }
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "unauthorized" });
  }
  const token = header.slice(7);
  const expectedHash = crypto.createHash("sha256").update(AUTH_TOKEN).digest();
  const tokenHash = crypto.createHash("sha256").update(token).digest();
  if (!crypto.timingSafeEqual(tokenHash, expectedHash)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}

// === Post ID Validation ===
function validatePostId(req, res, next) {
  if (!/^post_\d{10,15}_[a-z0-9]{4,8}$/.test(req.params.id)) {
    return res.status(400).json({ error: "invalid post id" });
  }
  next();
}

// === MongoDB Connection ===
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

mongoose.connection.on("disconnected", () => { dbReady = false; });
mongoose.connection.on("reconnected", () => { dbReady = true; });

// === Health Check ===
app.get("/health", (req, res) => {
  res.json({
    status: dbReady ? "ok" : "degraded",
    db: dbReady ? "connected" : "disconnected",
    uptime: process.uptime(),
  });
});

// === Schema ===
const CATEGORIES = ["thought", "reflection", "poem", "story", "lyric", "sketch", "sound", "note"];

const postSchema = new mongoose.Schema({
  postId: { type: String, required: true, unique: true, index: true },
  title: { type: String, required: true, maxlength: 200 },
  category: { type: String, enum: CATEGORIES, default: "note" },
  content: { type: String, required: true },
  media: [{
    id: { type: String },
    type: { type: String },
    data: { type: String },
  }],
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
const Post = mongoose.model("Post", postSchema);

// === Routes ===

// List posts (public)
app.get("/api/posts", async (req, res) => {
  try {
    const query = {};
    if (req.query.category && CATEGORIES.includes(req.query.category)) {
      query.category = req.query.category;
    }
    const posts = await Post.find(query, "postId title category content media createdAt updatedAt")
      .sort({ createdAt: -1 })
      .lean();
    // Strip media data from list response for performance
    const stripped = posts.map(({ media, ...rest }) => ({
      ...rest,
      mediaCount: media ? media.length : 0,
      mediaThumbnail: media && media.length > 0 ? { id: media[0].id, type: media[0].type, data: media[0].data } : null,
    }));
    res.json({ posts: stripped });
  } catch (err) {
    console.error("List posts error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Get single post (public)
app.get("/api/posts/:id", validatePostId, async (req, res) => {
  try {
    const post = await Post.findOne({ postId: req.params.id });
    if (!post) return res.status(404).json({ error: "not found" });
    res.json({ post });
  } catch (err) {
    console.error("Get post error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Create post (auth required)
app.post("/api/posts", requireAuth, writeLimiter, async (req, res) => {
  try {
    const { title, category, content, media } = req.body;
    if (!title || typeof title !== "string" || title.length > 200) {
      return res.status(400).json({ error: "title required (max 200 chars)" });
    }
    if (!content || typeof content !== "string") {
      return res.status(400).json({ error: "content required" });
    }
    if (category && !CATEGORIES.includes(category)) {
      return res.status(400).json({ error: "invalid category" });
    }
    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 8);
    const postId = `post_${ts}_${rand}`;
    const post = await Post.create({
      postId,
      title: title.trim(),
      category: category || "note",
      content,
      media: Array.isArray(media) ? media.slice(0, 10) : [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    res.status(201).json({ post });
  } catch (err) {
    console.error("Create post error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Update post (auth required)
app.put("/api/posts/:id", requireAuth, validatePostId, writeLimiter, async (req, res) => {
  try {
    const { title, category, content, media } = req.body;
    const update = { updatedAt: new Date() };
    if (title !== undefined) {
      if (typeof title !== "string" || title.length > 200 || !title.trim()) {
        return res.status(400).json({ error: "title required (max 200 chars)" });
      }
      update.title = title.trim();
    }
    if (category !== undefined) {
      if (!CATEGORIES.includes(category)) {
        return res.status(400).json({ error: "invalid category" });
      }
      update.category = category;
    }
    if (content !== undefined) {
      if (typeof content !== "string") {
        return res.status(400).json({ error: "content must be a string" });
      }
      update.content = content;
    }
    if (media !== undefined) {
      update.media = Array.isArray(media) ? media.slice(0, 10) : [];
    }
    const post = await Post.findOneAndUpdate(
      { postId: req.params.id },
      update,
      { new: true },
    );
    if (!post) return res.status(404).json({ error: "not found" });
    res.json({ post });
  } catch (err) {
    console.error("Update post error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Delete post (auth required)
app.delete("/api/posts/:id", requireAuth, validatePostId, writeLimiter, async (req, res) => {
  try {
    const result = await Post.deleteOne({ postId: req.params.id });
    if (result.deletedCount === 0) return res.status(404).json({ error: "not found" });
    res.json({ ok: true });
  } catch (err) {
    console.error("Delete post error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Auth check endpoint (for admin UI)
app.get("/api/auth/check", authLimiter, requireAuth, (req, res) => {
  res.json({ ok: true });
});

// Fallback: serve index.html
app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Sanctum running on http://localhost:${PORT}`);
});
