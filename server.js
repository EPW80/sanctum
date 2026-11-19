require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const path = require("path");

const analytics = require("./lib/analytics");
const { catalogFilter, catalogSummary } = require("./lib/catalog");
const { createShellReader } = require("./lib/frontend-shell");
const ai = require("./lib/ai");
const { multipartPosts } = require("./lib/uploads");
const { streamMedia } = require("./lib/media-stream");
const authSession = require("./lib/auth-session");
const { Readable } = require("node:stream");

const app = express();
app.disable("x-powered-by");
const PRODUCTION = process.env.NODE_ENV === "production";
// Trust one production proxy hop to prevent spoofed client IPs.
app.set("trust proxy", PRODUCTION ? 1 : false);
const PORT = process.env.PORT || 3000;
const rateMax = (n) => (process.env.NODE_ENV === "test" ? 100000 : n);
const AUTH_TOKEN = process.env.AUTH_TOKEN;
const AUTH_TOKEN_MIN = 32;
// Canonical origin from PUBLIC_URL; request Host headers are never trusted for links.
const PUBLIC_ORIGIN = (() => {
  try { return process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).origin : null; }
  catch { return null; }
})();

if (PRODUCTION) {
  if (!AUTH_TOKEN || AUTH_TOKEN.length < AUTH_TOKEN_MIN) {
    console.error(`Refusing to start: AUTH_TOKEN must be at least ${AUTH_TOKEN_MIN} characters in production`);
    process.exit(1);
  }
  if (!PUBLIC_ORIGIN) console.warn("PUBLIC_URL is not set: RSS links fall back to a fixed placeholder");
} else if (AUTH_TOKEN && AUTH_TOKEN.length < AUTH_TOKEN_MIN) {
  console.warn(`AUTH_TOKEN is shorter than ${AUTH_TOKEN_MIN} characters; use a longer random value in production`);
}

const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const TIP_ORIGIN_OK =
  !!process.env.PUBLIC_URL || process.env.NODE_ENV !== "production";
const TIPS_ENABLED = !!STRIPE_SECRET_KEY && TIP_ORIGIN_OK;
const TIP_AMOUNTS = [1, 3, 5];
if (STRIPE_SECRET_KEY && !TIP_ORIGIN_OK) {
  console.warn(
    "Tips disabled: set PUBLIC_URL so Stripe return links can't be forged",
  );
}

const readIndex = createShellReader(
  path.join(__dirname, "public", "index.html"),
  { cache: process.env.NODE_ENV === "production" },
);

app.use(
  cors({
    origin:
      process.env.CORS_ORIGIN ||
      (PRODUCTION && PUBLIC_ORIGIN) ||
      "http://localhost:3000",
  }),
);

if (PRODUCTION) {
  app.use((req, res, next) => {
    if (req.path === "/health") return next();
    if (req.header("x-forwarded-proto") !== "https") {
      const origin = PUBLIC_ORIGIN
        ? PUBLIC_ORIGIN.replace(/^http:/, "https:")
        : `https://${req.header("host")}`;
      return res.redirect(301, `${origin}${req.url}`);
    }
    next();
  });
}

app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");
  res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.set("Cross-Origin-Opener-Policy", "same-origin");
  res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// Authenticated API responses (drafts, AI runs, stats) must never be stored by
// a shared cache and served to someone else.
app.use("/api/", (req, res, next) => {
  res.vary("Authorization");
  if (req.headers.authorization) res.set("Cache-Control", "private, no-store");
  next();
});

// Public bodies stay small (256 KB still fits a 50k-character AI draft). The
// 50 MB legacy base64 post path is parsed only after auth, per route.
const JSON_SMALL = "256kb";
const jsonLarge = express.json({ limit: "50mb" });
app.use("/api/analytics/pageview", express.json({ limit: "1kb" }));
app.use((req, res, next) => {
  if (/^\/api\/posts(\/[^/]+)?$/.test(req.path) && (req.method === "POST" || req.method === "PUT")) return next();
  return express.json({ limit: JSON_SMALL })(req, res, next);
});

function serveIndex(req, res) {
  // Escape "<" so JSON cannot close its script tag.
  const config = JSON.stringify({
    categories: CATEGORIES,
    reactions: REACTIONS,
    tipsEnabled: TIPS_ENABLED,
    analyticsEnabled: analytics.enabled,
    aiEnabled: ai.enabled,
  }).replace(/</g, "\\u003c");
  const html = readIndex().replace("__SANCTUM_CONFIG__", () => config);
  res.set("Cache-Control", "no-cache");
  res.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  );
  res.set("Content-Type", "text/html; charset=utf-8");
  res.send(html);
}

app.get("/", serveIndex);
app.get("/index.html", serveIndex);

const readLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: rateMax(200),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many requests — try again later" },
});

// Register media before the API limiter to avoid throttling media-heavy pages.
app.get("/api/media/:id", async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    return res.status(400).json({ error: "invalid media id" });
  }
  if (!bucket) return res.status(503).json({ error: "media unavailable" });
  try {
    const _id = new mongoose.Types.ObjectId(req.params.id);
    // Draft and scheduled media stay private even if a file id is guessed.
    const owner = tokenValid(req);
    if (!owner && !(await Post.exists({ "media.fileId": _id, ...publicFilter() }))) {
      return res.status(404).json({ error: "not found" });
    }
    const files = await bucket.find({ _id }).limit(1).toArray();
    if (!files.length) return res.status(404).json({ error: "not found" });
    streamMedia(req, res, {
      mime: files[0].contentType, total: files[0].length,
      safe: SAFE_MEDIA_TYPE.test(files[0].contentType || ""),
      ...(owner ? { cache: "private, no-store" } : {}),
      open: (start, end) => bucket.openDownloadStream(_id, { start, end }),
    });
  } catch (err) {
    console.error("Media serve error:", err.message);
    if (!res.headersSent) res.status(500).json({ error: "server error" });
  }
});

// Legacy list items have no fileId. Give them a stream URL without embedding
// base64 in list responses or counting a playback request as a post view.
app.get("/api/posts/:id/media/:mediaId", validatePostId, async (req, res) => {
  try {
    const owner = tokenValid(req);
    const post = await Post.findOne({ postId: req.params.id, ...(owner ? {} : publicFilter()) }).select("media").lean();
    const media = post?.media?.find((m) => m.id === req.params.mediaId);
    if (!media) return res.status(404).json({ error: "not found" });
    if (media.fileId) return res.redirect(307, `/api/media/${media.fileId}`);
    const match = /^data:([^;,]+);base64,(.+)$/s.exec(media.data || "");
    if (!match || match[2].length > 16_777_216) return res.status(404).json({ error: "media unavailable" });
    const bytes = Buffer.from(match[2], "base64");
    streamMedia(req, res, {
      mime: match[1], total: bytes.length, safe: SAFE_MEDIA_TYPE.test(match[1]),
      cache: owner ? "private, no-store" : "public, no-cache",
      open: (start, end) => Readable.from([bytes.subarray(start, end)]),
    });
  } catch (err) {
    console.error("Legacy media serve error:", err.message);
    if (!res.headersSent) res.status(500).json({ error: "server error" });
  }
});

app.use("/api/", readLimiter);

// Only invalid supplied tokens count toward the shared per-IP auth budget.
const authFailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: rateMax(10),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  skip: (req) => !req.headers.authorization,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req) => tokenValid(req),
  message: { error: "too many auth attempts — try again later" },
});
app.use("/api/", authFailLimiter);

const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: rateMax(30),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many write requests — try again later" },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: rateMax(5),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many auth attempts — try again later" },
});

const reactionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: rateMax(60),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many reactions — try again later" },
});

const tipLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: rateMax(20),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many tip requests — try again later" },
});

app.use(express.static(path.join(__dirname, "public")));

// Accepts the master AUTH_TOKEN (scripts, legacy clients) or a live session
// token minted by POST /api/auth/session.
function tokenValid(req) {
  return authSession.credentialValid(AUTH_TOKEN, req);
}

function requireAuth(req, res, next) {
  if (!AUTH_TOKEN) {
    return res
      .status(503)
      .json({ error: "server not configured — AUTH_TOKEN missing" });
  }
  if (!tokenValid(req)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}

// Missing status/publishAt fields keep legacy posts publicly visible.
function publicFilter() {
  return {
    status: { $ne: "draft" },
    $or: [{ publishAt: null }, { publishAt: { $lte: new Date() } }],
  };
}

function isPubliclyVisible(post) {
  return (
    post.status !== "draft" &&
    (!post.publishAt || new Date(post.publishAt) <= new Date())
  );
}

function validatePostId(req, res, next) {
  if (!/^post_\d{10,15}_[a-z0-9]{4,8}$/.test(req.params.id)) {
    return res.status(400).json({ error: "invalid post id" });
  }
  next();
}

const SAFE_MEDIA_TYPE =
  /^(image\/(png|jpeg|gif|webp|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)$/i;

function validateMedia(mediaArray) {
  if (!Array.isArray(mediaArray))
    return { valid: false, error: "media must be an array" };
  if (mediaArray.length > 10)
    return { valid: false, error: "media limited to 10 items" };
  const MAX_DATA_LEN = 16_777_216; // base64 ceiling of 12MB
  for (let i = 0; i < mediaArray.length; i++) {
    const m = mediaArray[i];
    if (!m || typeof m !== "object")
      return { valid: false, error: `media[${i}]: must be an object` };
    if (typeof m.id !== "string" || !/^[\w-]{1,64}$/.test(m.id))
      return { valid: false, error: `media[${i}]: id required` };
    if (m.size !== undefined && (!Number.isSafeInteger(m.size) || m.size < 0))
      return { valid: false, error: `media[${i}]: invalid size` };
    if (typeof m.type !== "string" || !SAFE_MEDIA_TYPE.test(m.type))
      return {
        valid: false,
        error: `media[${i}]: unsupported media type`,
      };
    if (m.duration !== undefined && (!Number.isFinite(m.duration) || m.duration < 0))
      return { valid: false, error: "invalid audio duration" };
    if (m.peaks !== undefined && (!Array.isArray(m.peaks) || m.peaks.length > 128 || m.peaks.some((n) => !Number.isFinite(n) || n < 0 || n > 1)))
      return { valid: false, error: "invalid waveform peaks" };
    const hasData = typeof m.data === "string";
    const hasFileId =
      typeof m.fileId === "string" && /^[a-f0-9]{24}$/i.test(m.fileId);
    if (!hasData && !hasFileId)
      return { valid: false, error: `media[${i}]: data or fileId required` };
    if (hasData && m.data.length > MAX_DATA_LEN)
      return { valid: false, error: `media[${i}]: data exceeds 12MB` };
  }
  return { valid: true };
}

const TAG_MAX_LEN = 30;
const TAGS_MAX = 10;
function normalizeTag(s) {
  return String(s).trim().toLowerCase().replace(/\s+/g, " ");
}
function validateTags(raw) {
  if (!Array.isArray(raw))
    return { valid: false, error: "tags must be an array" };
  const seen = new Set();
  for (const t of raw) {
    if (typeof t !== "string")
      return { valid: false, error: "tags must be strings" };
    const norm = normalizeTag(t);
    if (!norm) continue;
    if (norm.length > TAG_MAX_LEN)
      return { valid: false, error: `tag exceeds ${TAG_MAX_LEN} characters` };
    seen.add(norm);
  }
  if (seen.size > TAGS_MAX)
    return { valid: false, error: `tags limited to ${TAGS_MAX}` };
  return { valid: true, tags: [...seen] };
}

function normalizeReactions(raw, skullCount) {
  const out = {};
  if (raw instanceof Map) {
    for (const [k, v] of raw) out[k] = v;
  } else if (raw && typeof raw === "object") {
    Object.assign(out, raw);
  }
  if (skullCount) out.skull = (out.skull || 0) + skullCount;
  return out;
}

function mediaUrl(m, postId) {
  if (m.fileId) return `/api/media/${m.fileId}`;
  if (typeof m.data === "string") return m.data;
  if (postId) return `/api/posts/${encodeURIComponent(postId)}/media/${encodeURIComponent(m.id)}`;
  return null;
}

function serializePostForList(post) {
  const { media, reactions, skullCount, ...rest } = post;
  const arr = Array.isArray(media) ? media : [];
  return {
    ...rest,
    reactions: normalizeReactions(reactions, skullCount),
    viewCount: rest.viewCount || 0,
    mediaCount: arr.length,
    artist: rest.artist || "sanctum",
    audio: arr.filter((m) => m.type?.startsWith("audio/")).map((m) => ({ id: m.id, type: m.type, url: mediaUrl(m, post.postId), duration: m.duration, peaks: m.peaks })),
    artwork: arr.find((m) => m.type?.startsWith("image/")) ? mediaUrl(arr.find((m) => m.type?.startsWith("image/")), post.postId) : null,
    mediaThumbnail:
      arr.length > 0
        ? { id: arr[0].id, type: arr[0].type, url: mediaUrl(arr[0], post.postId) }
        : null,
  };
}

function serializePostForDetail(post) {
  const obj = typeof post.toObject === "function" ? post.toObject() : post;
  const { reactions, skullCount, media, ...rest } = obj;
  const arr = Array.isArray(media) ? media : [];
  return {
    ...rest,
    media: arr.map((m) => ({
      id: m.id,
      type: m.type,
      fileId: m.fileId,
      url: mediaUrl(m),
      duration: m.duration,
      peaks: m.peaks,
    })),
    reactions: normalizeReactions(reactions, skullCount),
    viewCount: rest.viewCount || 0,
  };
}

// Neighbours always use public posts, even for authenticated previews. Ordering
// includes an _id tiebreaker so posts sharing a createdAt never get skipped.
async function findNeighbours(post) {
  const projection = "postId title";
  const base = publicFilter();
  const createdAt = post.createdAt;
  const _id = post._id;
  const [older, newer] = await Promise.all([
    Post.findOne({
      ...base,
      $and: [
        {
          $or: [
            { createdAt: { $lt: createdAt } },
            { createdAt, _id: { $lt: _id } },
          ],
        },
      ],
    })
      .sort({ createdAt: -1, _id: -1 })
      .select(projection)
      .lean(),
    Post.findOne({
      ...base,
      $and: [
        {
          $or: [
            { createdAt: { $gt: createdAt } },
            { createdAt, _id: { $gt: _id } },
          ],
        },
      ],
    })
      .sort({ createdAt: 1, _id: 1 })
      .select(projection)
      .lean(),
  ]);
  const brief = (p) => (p ? { postId: p.postId, title: p.title } : null);
  return { prev: brief(older), next: brief(newer) };
}

// Date+id pagination cursors. The token is "<iso>::<hex-id>"; a plain ISO string
// still decodes (backward compatible with any in-flight cursor) and pages
// strictly before that instant. The _id tiebreaker keeps posts that share a
// createdAt from being dropped between pages.
function encodeListCursor(date, id) {
  return `${date.toISOString()}::${String(id)}`;
}

function decodeListCursor(token) {
  if (typeof token !== "string") return null;
  const sep = token.indexOf("::");
  if (sep < 0) {
    const d = new Date(token);
    if (isNaN(d.getTime())) return null;
    return { createdAt: d, _id: null };
  }
  const idHex = token.slice(sep + 2);
  if (!/^[a-f0-9]{24}$/i.test(idHex)) return null;
  const d = new Date(token.slice(0, sep));
  if (isNaN(d.getTime())) return null;
  return { createdAt: d, _id: new mongoose.Types.ObjectId(idHex) };
}

function xmlEsc(s) {
  return String(s).replace(
    /[<>&'"]/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        "'": "&apos;",
        '"': "&quot;",
      })[c],
  );
}

// The feed is publicly cached, so production links never come from the Host
// header (cache poisoning). Development falls back to the request host.
function feedBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  if (PRODUCTION) return "https://localhost";
  return `${req.protocol || "http"}://${req.header("host")}`;
}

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

let bucket;
mongoose.connection.once("open", () => {
  bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: "media",
  });
});

const MEDIA_MAX_BYTES = 12 * 1024 * 1024; // 12MB per file (decoded)

async function storeDataUri(dataUri) {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUri);
  if (!m) throw new Error("invalid data URI");
  const mime = m[1];
  if (!SAFE_MEDIA_TYPE.test(mime)) throw new Error("unsupported media type");
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > MEDIA_MAX_BYTES) throw new Error("media exceeds 12MB");
  const fileId = new mongoose.Types.ObjectId();
  await new Promise((resolve, reject) => {
    const ws = bucket.openUploadStreamWithId(fileId, fileId.toString(), {
      contentType: mime,
    });
    ws.on("error", reject);
    ws.on("finish", resolve);
    ws.end(buf);
  });
  return { fileId, type: mime, size: buf.length };
}

async function deleteMediaFiles(fileIds) {
  for (const id of fileIds) {
    try {
      await bucket.delete(new mongoose.Types.ObjectId(id));
    } catch (err) {
      if (!/FileNotFound/i.test(err.message))
        console.error("media delete:", err.message);
    }
  }
}

async function persistMedia(mediaArray) {
  const out = [];
  for (const m of mediaArray) {
    if (typeof m.data === "string") {
      const stored = await storeDataUri(m.data);
      out.push({
        id: m.id,
        type: stored.type,
        fileId: stored.fileId,
        size: stored.size,
        duration: m.duration, peaks: m.peaks,
      });
    } else {
      out.push({
        id: m.id,
        type: m.type,
        fileId: new mongoose.Types.ObjectId(m.fileId),
        size: m.size,
        duration: m.duration, peaks: m.peaks,
      });
    }
  }
  return out;
}

app.get("/health", (req, res) => {
  res.json({
    status: dbReady ? "ok" : "degraded",
    db: dbReady ? "connected" : "disconnected",
    uptime: process.uptime(),
  });
});

const CATEGORIES = [
  "thought",
  "reflection",
  "poem",
  "story",
  "lyric",
  "sketch",
  "sound",
  "note",
];
const REACTIONS = [
  { key: "skull", glyph: "☠", label: "appreciate" },
  { key: "star", glyph: "✦", label: "shine" },
  { key: "bloom", glyph: "❀", label: "bloom" },
  { key: "moon", glyph: "☾", label: "linger" },
];
const REACTION_KEYS = new Set(REACTIONS.map((r) => r.key));
const CONTENT_MAX = 50_000;
const LIST_PAGE_DEFAULT = 20;
const LIST_PAGE_MAX = 50;
const FEED_MAX = 30;
const SEARCH_OFFSET_MAX = 1000;

const postSchema = new mongoose.Schema({
  postId: { type: String, required: true, unique: true, index: true },
  title: { type: String, required: true, maxlength: 200 },
  category: { type: String, enum: CATEGORIES, default: "note" },
  content: { type: String, default: "", maxlength: CONTENT_MAX },
  artist: { type: String, maxlength: 200, default: "sanctum" },
  media: [
    {
      id: { type: String },
      type: { type: String }, // mime, e.g. image/png, video/mp4
      fileId: { type: mongoose.Schema.Types.ObjectId },
      size: { type: Number },
      duration: { type: Number },
      peaks: [Number],
    },
  ],
  status: { type: String, enum: ["draft", "published"], default: "published" },
  publishAt: { type: Date, default: null },
  tags: { type: [String], default: [] },
  aiRunId: { type: String, default: null },
  skullCount: { type: Number, default: 0, min: 0 },
  reactions: { type: Map, of: Number, default: {} },
  viewCount: { type: Number, default: 0, min: 0 },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});
postSchema.index({ createdAt: -1 });
postSchema.index({ category: 1, createdAt: -1 });
postSchema.index({ status: 1, publishAt: 1 });
postSchema.index({ tags: 1 });
postSchema.index({ "media.fileId": 1 });
postSchema.index({ title: "text", content: "text" });
const Post = mongoose.model("Post", postSchema);

ai.mount(app, { Post, categories: CATEGORIES, publicFilter, requireAuth, limiter: writeLimiter });

const analyticsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: rateMax(120),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many analytics requests" },
});

app.post("/api/analytics/pageview", analyticsLimiter, async (req, res) => {
  if (!analytics.enabled || tokenValid(req)) return res.status(204).end();
  const body = req.body;
  if (!body || Array.isArray(body) || !["board", "post"].includes(body.target) ||
      Object.keys(body).some((key) => !["target", "postId", "referrer"].includes(key)) ||
      (body.target === "board" && body.postId !== undefined) ||
      (body.target === "post" && (typeof body.postId !== "string" || !/^post_\d{10,15}_[a-z0-9]{4,8}$/.test(body.postId)))) {
    return res.status(400).json({ error: "invalid pageview" });
  }
  let source;
  try {
    const ownHostname = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).hostname : req.hostname;
    source = analytics.normalizeSource(body.referrer, ownHostname);
  } catch {
    return res.status(400).json({ error: "invalid referrer hostname" });
  }
  try {
    if (body.target === "post" && !await Post.exists({ postId: body.postId, ...publicFilter() })) {
      return res.status(404).json({ error: "not found" });
    }
    await analytics.record(analytics.Traffic, { page: body.target === "board" ? "board" : body.postId, source });
  } catch {
    console.error("Analytics aggregate write failed");
  }
  res.status(204).end();
});

app.get("/api/analytics/summary", requireAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  if (req.query.days !== undefined && !["7", "30", "90"].includes(req.query.days)) {
    return res.status(400).json({ error: "days must be 7, 30, or 90" });
  }
  if (!analytics.enabled) return res.json({ enabled: false });
  try {
    res.json(await analytics.summary(Number(req.query.days || 30), Post, publicFilter, REACTION_KEYS));
  } catch {
    console.error("Analytics summary failed");
    res.status(500).json({ error: "could not load analytics" });
  }
});

app.get("/api/posts", async (req, res) => {
  try {
    const visibility = req.query.status === "all" && tokenValid(req) ? {} : publicFilter();
    const query = catalogFilter(req.query, CATEGORIES, visibility, normalizeTag);
    const isSearch = !!query.$text;
    const ascending = req.query.sort === "oldest";
    const direction = ascending ? 1 : -1;
    const compare = ascending ? "$gt" : "$lt";

    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || LIST_PAGE_DEFAULT, 1),
      LIST_PAGE_MAX,
    );
    const offset = isSearch
      ? Math.min(
          Math.max(parseInt(req.query.offset, 10) || 0, 0),
          SEARCH_OFFSET_MAX,
        )
      : 0;
    if (!isSearch && req.query.before) {
      const cursor = decodeListCursor(req.query.before);
      if (cursor) {
        query.$and = [
          cursor._id
            ? {
                $or: [
                  { createdAt: { [compare]: cursor.createdAt } },
                  { createdAt: cursor.createdAt, _id: { [compare]: cursor._id } },
                ],
              }
            : { createdAt: { [compare]: cursor.createdAt } },
        ];
      }
    }

    // Exclude media bytes, including legacy inline data, from list queries.
    const projection =
      "postId title artist category content media.id media.type media.fileId media.duration media.peaks status publishAt tags skullCount reactions viewCount createdAt updatedAt";
    let cursor = Post.find(query, projection);
    if (isSearch) {
      cursor = cursor
        .select({ score: { $meta: "textScore" } })
        // Break score ties to keep offset pages stable.
        .sort({ score: { $meta: "textScore" }, createdAt: -1, _id: -1 });
    } else {
      cursor = cursor.sort({ createdAt: direction, _id: direction });
    }
    const docs = await cursor
      .skip(offset)
      .limit(limit + 1)
      .lean();
    const hasMore =
      docs.length > limit && (!isSearch || offset + limit <= SEARCH_OFFSET_MAX);
    const posts = docs.slice(0, limit);
    const last = posts[posts.length - 1];
    const nextCursor =
      hasMore && !isSearch && last
        ? encodeListCursor(new Date(last.createdAt), last._id)
        : null;
    const nextOffset = hasMore && isSearch ? offset + limit : null;
    res.json({
      posts: posts.map(serializePostForList),
      hasMore,
      nextCursor,
      nextOffset,
    });
  } catch (err) {
    console.error("List posts error:", err.message);
    res.status(err.status === 400 ? 400 : 500).json({ error: err.status === 400 ? err.message : "server error" });
  }
});

app.get("/api/counts", async (req, res) => {
  try {
    const rows = await Post.aggregate([
      { $match: publicFilter() },
      { $group: { _id: "$category", count: { $sum: 1 } } },
    ]);
    const counts = { all: 0 };
    for (const c of CATEGORIES) counts[c] = 0;
    for (const { _id, count } of rows) {
      counts.all += count;
      if (_id in counts) counts[_id] = count;
    }
    res.json({ counts });
  } catch (err) {
    console.error("Counts error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Summary is always public, including when requested by an authenticated owner.
app.get("/api/posts/summary", async (req, res) => {
  try {
    res.json(await catalogSummary(Post, req.query, CATEGORIES, publicFilter(), normalizeTag));
  } catch (err) {
    console.error("Catalog summary error:", err.message);
    res.status(err.status === 400 ? 400 : 500).json({ error: err.status === 400 ? err.message : "server error" });
  }
});

app.get("/api/posts/:id", validatePostId, async (req, res) => {
  try {
    const post = await Post.findOne({ postId: req.params.id });
    if (!post) return res.status(404).json({ error: "not found" });
    if (!isPubliclyVisible(post) && !tokenValid(req)) {
      return res.status(404).json({ error: "not found" });
    }
    if (isPubliclyVisible(post) && !tokenValid(req)) {
      post.viewCount = (post.viewCount || 0) + 1;
      await Post.updateOne(
        { postId: req.params.id },
        { $inc: { viewCount: 1 } },
      );
    }
    const { prev, next } = await findNeighbours(post);
    res.json({ post: serializePostForDetail(post), prev, next });
  } catch (err) {
    console.error("Get post error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

app.post(
  "/api/posts/:id/react",
  reactionLimiter,
  validatePostId,
  async (req, res) => {
    try {
      const { type } = req.body || {};
      if (typeof type !== "string" || !REACTION_KEYS.has(type)) {
        return res.status(400).json({ error: "invalid reaction type" });
      }
      const post = await Post.findOneAndUpdate(
        { postId: req.params.id, ...publicFilter() },
        { $inc: { [`reactions.${type}`]: 1 } },
        { new: true, projection: { reactions: 1, skullCount: 1 } },
      );
      if (!post) return res.status(404).json({ error: "not found" });
      if (!tokenValid(req)) {
        await analytics.record(analytics.Reactions, { postId: req.params.id, type });
      }
      res.json({
        reactions: normalizeReactions(post.reactions, post.skullCount),
      });
    } catch (err) {
      console.error("React error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

function validatePublish(body) {
  const out = { valid: true };
  if (body.status !== undefined) {
    if (body.status !== "draft" && body.status !== "published") {
      return { valid: false, error: "status must be draft or published" };
    }
    out.status = body.status;
  }
  if (body.publishAt !== undefined) {
    if (body.publishAt === null || body.publishAt === "") {
      out.publishAt = null;
    } else {
      const d = new Date(body.publishAt);
      if (isNaN(d.getTime()))
        return { valid: false, error: "invalid publishAt" };
      out.publishAt = d;
    }
  }
  return out;
}

app.post("/api/posts", requireAuth, writeLimiter, multipartPosts(() => bucket), jsonLarge, async (req, res) => {
  try {
    const { title, category, content = "", media, artist = "sanctum" } = req.body;
    if (
      !title ||
      typeof title !== "string" ||
      title.length > 200 ||
      !title.trim()
    ) {
      return res.status(400).json({ error: "title required (max 200 chars)" });
    }
    if (typeof artist !== "string" || artist.length > 200) return res.status(400).json({ error: "artist must be at most 200 characters" });
    if (typeof content !== "string" || (!content && !(Array.isArray(media) && media.some((m) => typeof m?.type === "string" && m.type.startsWith("audio/"))))) {
      return res.status(400).json({ error: "content required" });
    }
    if (content.length > CONTENT_MAX) {
      return res
        .status(400)
        .json({ error: `content exceeds ${CONTENT_MAX} character limit` });
    }
    if (category && !CATEGORIES.includes(category)) {
      return res.status(400).json({ error: "invalid category" });
    }
    const pub = validatePublish(req.body);
    if (!pub.valid) return res.status(400).json({ error: pub.error });
    let tags = [];
    if (req.body.tags !== undefined) {
      const tv = validateTags(req.body.tags);
      if (!tv.valid) return res.status(400).json({ error: tv.error });
      tags = tv.tags;
    }
    const aiRunId = req.body.aiRunId || null;
    try { await ai.checkPublication({ title, category: category || "note", content, tags, status: pub.status || "published" }, aiRunId, { Post, publicFilter }); }
    catch (err) { return res.status(err.status || 503).json({ error: err.status ? err.message : "AI evaluation unavailable." }); }
    let storedMedia = [];
    if (media !== undefined) {
      const mv = validateMedia(media);
      if (!mv.valid) return res.status(400).json({ error: mv.error });
      try {
        storedMedia = await persistMedia(media);
      } catch (e) {
        return res.status(400).json({ error: e.message });
      }
    }
    const ts = Date.now();
    const rand = Math.random().toString(36).slice(2, 8);
    const postId = `post_${ts}_${rand}`;
    const post = await Post.create({
      postId,
      title: title.trim(),
      artist: artist.trim() || "sanctum",
      category: category || "note",
      content,
      media: storedMedia,
      status: pub.status || "published",
      publishAt: pub.publishAt ?? null,
      tags,
      aiRunId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    req.mediaCommitted = true;
    res.status(201).json({ post: serializePostForDetail(post) });
  } catch (err) {
    console.error("Create post error:", err.message);
    res.status(500).json({ error: "server error" });
  } finally { await req.cleanupUploads?.(); }
});

app.put(
  "/api/posts/:id",
  requireAuth,
  validatePostId,
  writeLimiter,
  multipartPosts(() => bucket),
  jsonLarge,
  async (req, res) => {
    try {
      const { title, category, content, media, artist } = req.body;
      const update = { updatedAt: new Date() };
      if (artist !== undefined) {
        if (typeof artist !== "string" || artist.length > 200) return res.status(400).json({ error: "artist must be at most 200 characters" });
        update.artist = artist.trim() || "sanctum";
      }
      if (title !== undefined) {
        if (typeof title !== "string" || title.length > 200 || !title.trim()) {
          return res
            .status(400)
            .json({ error: "title required (max 200 chars)" });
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
        if (content.length > CONTENT_MAX) {
          return res
            .status(400)
            .json({ error: `content exceeds ${CONTENT_MAX} character limit` });
        }
        update.content = content;
      }
      const pub = validatePublish(req.body);
      if (!pub.valid) return res.status(400).json({ error: pub.error });
      if (pub.status !== undefined) update.status = pub.status;
      if (pub.publishAt !== undefined) update.publishAt = pub.publishAt;
      if (req.body.tags !== undefined) {
        const tv = validateTags(req.body.tags);
        if (!tv.valid) return res.status(400).json({ error: tv.error });
        update.tags = tv.tags;
      }
      const existing = await Post.findOne({ postId: req.params.id }).select("title category content media tags status aiRunId updatedAt").lean();
      if (!existing) return res.status(404).json({ error: "not found" });
      const nextMedia = media === undefined ? existing.media : media;
      if (!(update.content === undefined ? existing.content : update.content) && !(Array.isArray(nextMedia) && nextMedia.some((m) => typeof m?.type === "string" && m.type.startsWith("audio/")))) {
        return res.status(400).json({ error: "content required for posts without audio" });
      }
      // Stored provenance persists even when a caller omits or clears it.
      update.aiRunId = req.body.aiRunId || existing.aiRunId || null;
      try { await ai.checkPublication({ ...existing, ...update }, update.aiRunId, { Post, publicFilter }); }
      catch (err) { return res.status(err.status || 503).json({ error: err.status ? err.message : "AI evaluation unavailable." }); }
      // Commit the same text snapshot checked above, guarded against concurrent edits.
      for (const key of ["title", "category", "content", "tags", "status"]) {
        if (update[key] === undefined) update[key] = existing[key];
      }
      let removedFileIds = [];
      if (media !== undefined) {
        const mv = validateMedia(media);
        if (!mv.valid) return res.status(400).json({ error: mv.error });
        const current = await Post.findOne(
          { postId: req.params.id },
          "media",
        ).lean();
        if (!current) return res.status(404).json({ error: "not found" });
        const keptIds = new Set(
          media.filter((m) => m.fileId).map((m) => String(m.fileId)),
        );
        removedFileIds = (current.media || [])
          .map((m) => m.fileId)
          .filter((fid) => fid && !keptIds.has(String(fid)));
        try {
          update.media = await persistMedia(media);
        } catch (e) {
          return res.status(400).json({ error: e.message });
        }
      }
      const post = await Post.findOneAndUpdate(
        { postId: req.params.id, updatedAt: existing.updatedAt },
        update,
        { new: true },
      );
      if (!post) return res.status(409).json({ error: "Post changed while saving. Reload it before trying again." });
      req.mediaCommitted = true;
      if (removedFileIds.length) await deleteMediaFiles(removedFileIds);
      res.json({ post: serializePostForDetail(post) });
    } catch (err) {
      console.error("Update post error:", err.message);
      res.status(500).json({ error: "server error" });
    } finally { await req.cleanupUploads?.(); }
  },
);

app.delete(
  "/api/posts/:id",
  requireAuth,
  validatePostId,
  writeLimiter,
  async (req, res) => {
    try {
      const post = await Post.findOne(
        { postId: req.params.id },
        "media",
      ).lean();
      if (!post) return res.status(404).json({ error: "not found" });
      await Post.deleteOne({ postId: req.params.id });
      const fileIds = (post.media || []).map((m) => m.fileId).filter(Boolean);
      if (fileIds.length) await deleteMediaFiles(fileIds);
      res.json({ ok: true });
    } catch (err) {
      console.error("Delete post error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

app.get("/api/auth/check", authLimiter, requireAuth, (req, res) => {
  res.json({ ok: true });
});

// Login exchanges the master token for a session token; a live session token
// renews itself (sliding 30 min, capped at 12 h from the original login).
const sessionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: rateMax(60),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many auth attempts — try again later" },
});
app.post("/api/auth/session", sessionLimiter, requireAuth, (req, res) => {
  const token = authSession.bearer(req);
  const current = token.startsWith("sess.")
    ? authSession.verifySession(AUTH_TOKEN, token)
    : null;
  res.json(authSession.issueSession(AUTH_TOKEN, Date.now(), current?.issued));
});

const STRIPE_API = "https://api.stripe.com/v1";

// Trust only PUBLIC_URL or local development hosts for Stripe return links.
function tipBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  const host = req.header("host") || "";
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) {
    return `${req.protocol || "http"}://${host}`;
  }
  return null;
}

async function stripeFetch(path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(`${STRIPE_API}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
        ...(body
          ? { "Content-Type": "application/x-www-form-urlencoded" }
          : {}),
      },
      body: body ? body.toString() : undefined,
      signal: ctrl.signal,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(
        (data.error && data.error.message) || `stripe ${res.status}`,
      );
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

app.post("/api/tip", tipLimiter, async (req, res) => {
  const amount = req.body && req.body.amount;
  if (!TIP_AMOUNTS.includes(amount)) {
    return res.status(400).json({ error: "invalid amount" });
  }
  if (!TIPS_ENABLED) return res.status(503).json({ error: "tips unavailable" });
  const base = tipBaseUrl(req);
  if (!base) {
    console.error(
      `Tip session refused: untrusted Host "${req.header("host")}" and no PUBLIC_URL`,
    );
    return res.status(503).json({ error: "tips unavailable" });
  }
  try {
    const session = await stripeFetch(
      "/checkout/sessions",
      new URLSearchParams({
        mode: "payment",
        submit_type: "donate",
        // Opt out of merchant-of-record handling and its product tax requirements.
        "managed_payments[enabled]": "false",
        // Keep financing options off the tip checkout.
        "payment_method_types[0]": "card",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": String(amount * 100),
        "line_items[0][price_data][product_data][name]": "Tip to sanctum",
        success_url: `${base}/#/tip/thanks?s={CHECKOUT_SESSION_ID}`,
        cancel_url: `${base}/#/`,
      }),
    );
    res.json({ url: session.url });
  } catch (err) {
    console.error("Tip session error:", err.message);
    res.status(502).json({ error: "checkout unavailable" });
  }
});

app.get("/api/tip/:sessionId", tipLimiter, async (req, res) => {
  if (!/^cs_[A-Za-z0-9_]{10,120}$/.test(req.params.sessionId)) {
    return res.status(400).json({ error: "invalid session id" });
  }
  if (!TIPS_ENABLED) return res.status(503).json({ error: "tips unavailable" });
  try {
    const session = await stripeFetch(
      `/checkout/sessions/${req.params.sessionId}`,
    );
    res.json({
      paid: session.payment_status === "paid",
      amount: (session.amount_total || 0) / 100,
    });
  } catch (err) {
    console.error("Tip verify error:", err.message);
    res.status(502).json({ error: "verification unavailable" });
  }
});

app.get(["/feed.xml", "/rss", "/feed"], async (req, res) => {
  try {
    const base = feedBaseUrl(req);
    const posts = await Post.find(
      publicFilter(),
      "postId title category content createdAt",
    )
      .sort({ createdAt: -1 })
      .limit(FEED_MAX)
      .lean();
    const items = posts
      .map((p) => {
        const link = `${base}/#/post/${p.postId}`;
        const desc = (p.content || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 500);
        return `    <item>
      <title>${xmlEsc(p.title)}</title>
      <link>${xmlEsc(link)}</link>
      <guid isPermaLink="false">${xmlEsc(p.postId)}</guid>
      <category>${xmlEsc(p.category)}</category>
      <pubDate>${new Date(p.createdAt).toUTCString()}</pubDate>
      <description>${xmlEsc(desc)}</description>
    </item>`;
      })
      .join("\n");
    const lastBuild = posts.length
      ? new Date(posts[0].createdAt).toUTCString()
      : new Date().toUTCString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>sanctum</title>
    <link>${xmlEsc(base)}</link>
    <atom:link href="${xmlEsc(base + "/feed.xml")}" rel="self" type="application/rss+xml" />
    <description>Public content board</description>
    <language>en</language>
    <lastBuildDate>${lastBuild}</lastBuildDate>
${items}
  </channel>
</rss>`;
    res.set("Content-Type", "application/rss+xml; charset=utf-8");
    res.set("Cache-Control", "public, max-age=300");
    res.send(xml);
  } catch (err) {
    console.error("Feed error:", err.message);
    res.status(500).send("feed error");
  }
});

// The UI has no admin link; the owner types /admin. The router is hash-based.
app.get(["/admin", "/admin/upload"], (req, res) => {
  res.redirect(302, `/#${req.path}`);
});

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/"))
    return res.status(404).json({ error: "not found" });
  if (path.extname(req.path))
    return res.status(404).type("text/plain").send("not found");
  serveIndex(req, res, next);
});

// Last resort: never return Express's HTML error page (it includes a stack
// trace whenever NODE_ENV is not "production").
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error("Unhandled error:", err.message);
  if (res.headersSent) return res.destroy();
  const message =
    err.type === "entity.too.large" ? "request body too large"
    : err.type === "entity.parse.failed" ? "invalid JSON body"
    : status === 500 ? "server error" : "bad request";
  res.status(status).json({ error: message });
});

const server = app.listen(PORT, () => {
  console.log(`Sanctum running on http://localhost:${PORT}`);
});

// Allow full-length track uploads on slower connections without disabling timeouts.
server.requestTimeout = 10 * 60 * 1000;
