require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const path = require("path");
const crypto = require("crypto");
const fs = require("fs");

const app = express();
// Trust the platform proxy in production (Railway = 1 hop) so client IPs and
// x-forwarded-proto are read correctly. `true` is permissive — it lets clients spoof
// X-Forwarded-For to bypass IP rate limiting — so use a specific hop count. Locally
// there is no proxy, so trust nothing.
app.set("trust proxy", process.env.NODE_ENV === "production" ? 1 : false);
const PORT = process.env.PORT || 3000;
// Rate-limit ceilings are effectively disabled under the test runner, which fires
// many writes against one server instance. Production values are unchanged.
const rateMax = (n) => (process.env.NODE_ENV === "test" ? 100000 : n);
const AUTH_TOKEN = process.env.AUTH_TOKEN;

// === Tips ===
// One-time reader tips via Stripe Checkout. The whole feature is off (and the
// frontend hides its entry point) when no key is configured. Amounts are a fixed
// whitelist so no arbitrary charge can be requested.
// Stripe's return links decide where a payer lands after paying, so they must never
// be built from a client-supplied Host header — that would let anyone mint a genuine
// Checkout page for this account that hands off to their own site. In production
// PUBLIC_URL is therefore required, and tips stay off until it is set.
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

const INDEX_HTML = fs.readFileSync(
  path.join(__dirname, "public", "index.html"),
  "utf-8",
);

// === Security Middleware ===
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "http://localhost:3000",
  }),
);

// Redirect HTTP → HTTPS in production (Railway sets x-forwarded-proto)
if (process.env.NODE_ENV === "production") {
  app.use((req, res, next) => {
    if (req.path === "/health") return next();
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
  // Config rides in an application/json block, which never executes, so the page
  // needs no inline-script nonce. "<" is escaped so content can't close the tag.
  const config = JSON.stringify({
    categories: CATEGORIES,
    reactions: REACTIONS,
    tipsEnabled: TIPS_ENABLED,
  }).replace(/</g, "\\u003c");
  const html = INDEX_HTML.replace("__SANCTUM_CONFIG__", () => config);
  res.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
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
  max: rateMax(200),
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  message: { error: "too many requests — try again later" },
});

// Serve media bytes from GridFS (public). Registered before the read limiter so a
// media-heavy page isn't throttled like API calls. Honors HTTP Range for video.
app.get("/api/media/:id", async (req, res) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) {
    return res.status(400).json({ error: "invalid media id" });
  }
  if (!bucket) return res.status(503).json({ error: "media unavailable" });
  try {
    const _id = new mongoose.Types.ObjectId(req.params.id);
    const files = await bucket.find({ _id }).limit(1).toArray();
    if (!files.length) return res.status(404).json({ error: "not found" });
    const total = files[0].length;
    // Files stored before the type allowlist (or backfilled by migrate:media) may
    // carry a scriptable type such as SVG; serve those as an opaque download.
    const safe = SAFE_MEDIA_TYPE.test(files[0].contentType || "");
    res.set(
      "Content-Type",
      safe ? files[0].contentType : "application/octet-stream",
    );
    res.set("Content-Disposition", safe ? "inline" : "attachment");
    res.set("Accept-Ranges", "bytes");
    res.set("Cache-Control", "public, max-age=31536000, immutable");
    // Sandbox direct media loads so they cannot execute on this origin.
    res.set(
      "Content-Security-Policy",
      "sandbox; default-src 'none'; img-src 'self'; media-src 'self'",
    );

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m) {
        res.set("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }
      let start, end;
      if (m[1] === "") {
        // Suffix range: last N bytes. `bytes=-` and `bytes=-0` are unsatisfiable.
        const n = m[2] === "" ? 0 : parseInt(m[2], 10);
        if (!(n > 0)) {
          res.set("Content-Range", `bytes */${total}`);
          return res.status(416).end();
        }
        start = Math.max(0, total - n);
        end = total - 1;
      } else {
        start = parseInt(m[1], 10);
        end = m[2] === "" ? total - 1 : parseInt(m[2], 10);
      }
      if (isNaN(start) || isNaN(end)) {
        res.set("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }
      if (end >= total) end = total - 1;
      if (start > end || start < 0) {
        res.set("Content-Range", `bytes */${total}`);
        return res.status(416).end();
      }
      res.status(206);
      res.set("Content-Range", `bytes ${start}-${end}/${total}`);
      res.set("Content-Length", String(end - start + 1));
      bucket
        .openDownloadStream(_id, { start, end: end + 1 })
        .on("error", () => res.destroy())
        .pipe(res);
    } else {
      res.set("Content-Length", String(total));
      bucket
        .openDownloadStream(_id)
        .on("error", () => res.destroy())
        .pipe(res);
    }
  } catch (err) {
    console.error("Media serve error:", err.message);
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

// === Auth Middleware ===
// Timing-safe check of the Bearer token. Returns a boolean so read endpoints can
// optionally elevate (e.g. admin sees drafts) without short-circuiting the response.
function tokenValid(req) {
  if (!AUTH_TOKEN) return false;
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return false;
  const token = header.slice(7);
  const expectedHash = crypto.createHash("sha256").update(AUTH_TOKEN).digest();
  const tokenHash = crypto.createHash("sha256").update(token).digest();
  return crypto.timingSafeEqual(tokenHash, expectedHash);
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

// A post is publicly visible unless it's a draft or scheduled for the future.
// `$ne: "draft"` and `publishAt: null` both match documents missing the field, so
// pre-existing posts (which have neither) stay visible with no migration.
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

// === Post ID Validation ===
function validatePostId(req, res, next) {
  if (!/^post_\d{10,15}_[a-z0-9]{4,8}$/.test(req.params.id)) {
    return res.status(400).json({ error: "invalid post id" });
  }
  next();
}

// === Media Validation ===
// Raster images, audio and video only. SVG (and anything else a browser can run as
// a document) is refused so an upload can't script this origin.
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
    if (typeof m.id !== "string" || !m.id)
      return { valid: false, error: `media[${i}]: id required` };
    if (typeof m.type !== "string" || !SAFE_MEDIA_TYPE.test(m.type))
      return {
        valid: false,
        error: `media[${i}]: unsupported media type`,
      };
    // A new upload carries a base64 `data` URI; an existing item being kept carries
    // a `fileId` reference to an already-stored GridFS file.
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

// === Tag Validation ===
const TAG_MAX_LEN = 30;
const TAGS_MAX = 10;
// Canonical form of a tag: trimmed, lowercased, internal whitespace collapsed.
// Used both when storing tags and when matching the ?tag= filter, so they agree.
function normalizeTag(s) {
  return String(s).trim().toLowerCase().replace(/\s+/g, " ");
}
// Normalize, drop empties, and dedupe an incoming tags array. Returns
// { valid:false, error } or { valid:true, tags }.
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

// === Post Serialization ===
// Merge the reactions map/object with the legacy skullCount field into a plain
// { key: count } object so old skulls keep showing alongside the new set.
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

// URL the client uses to fetch a media item. New items reference a GridFS file;
// legacy (not-yet-backfilled) items fall back to their inline base64 data URI.
function mediaUrl(m) {
  if (m.fileId) return `/api/media/${m.fileId}`;
  if (typeof m.data === "string") return m.data;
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
    mediaThumbnail:
      arr.length > 0
        ? { id: arr[0].id, type: arr[0].type, url: mediaUrl(arr[0]) }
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
    })),
    reactions: normalizeReactions(reactions, skullCount),
    viewCount: rest.viewCount || 0,
  };
}

// Chronological neighbours for the post view's older/newer cards: `prev` is the
// post written before this one (rendered as "← older"), `next` the one after it
// ("newer →"). Always the public set — like /api/counts, a token doesn't widen the
// walk, so drafts and not-yet-due scheduled posts are never linked to. Only the two
// fields the cards show are projected.
async function findNeighbours(post) {
  const projection = "postId title";
  const [older, newer] = await Promise.all([
    Post.findOne({ ...publicFilter(), createdAt: { $lt: post.createdAt } })
      .sort({ createdAt: -1 })
      .select(projection)
      .lean(),
    Post.findOne({ ...publicFilter(), createdAt: { $gt: post.createdAt } })
      .sort({ createdAt: 1 })
      .select(projection)
      .lean(),
  ]);
  const brief = (p) => (p ? { postId: p.postId, title: p.title } : null);
  return { prev: brief(older), next: brief(newer) };
}

// === RSS Feed Helpers ===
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

// Absolute base URL for feed links. Prefer an explicit PUBLIC_URL, else derive
// from the (proxied) request so it works on Railway and locally.
function feedBaseUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, "");
  const proto = req.header("x-forwarded-proto") || req.protocol || "http";
  return `${proto}://${req.header("host")}`;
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

mongoose.connection.on("disconnected", () => {
  dbReady = false;
});
mongoose.connection.on("reconnected", () => {
  dbReady = true;
});

// === GridFS ===
// Media bytes live in a GridFS bucket ("media.files"/"media.chunks"), not inline on
// the post document. Post docs keep only a { fileId } reference.
let bucket;
mongoose.connection.once("open", () => {
  bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: "media",
  });
});

const MEDIA_MAX_BYTES = 12 * 1024 * 1024; // 12MB per file (decoded)

// Decode a base64 data URI and stream it into GridFS. Returns a media reference.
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

// Delete GridFS files by id, ignoring any that are already gone.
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

// Turn an incoming media array (a mix of new base64 `data` items and existing
// `fileId` references) into stored references, writing any new bytes to GridFS.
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
      });
    } else {
      out.push({
        id: m.id,
        type: m.type,
        fileId: new mongoose.Types.ObjectId(m.fileId),
        size: m.size,
      });
    }
  }
  return out;
}

// === Health Check ===
app.get("/health", (req, res) => {
  res.json({
    status: dbReady ? "ok" : "degraded",
    db: dbReady ? "connected" : "disconnected",
    uptime: process.uptime(),
  });
});

// === Schema ===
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
// Reaction set (key + display glyph + accessible label). Injected into the page.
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
  content: { type: String, required: true, maxlength: CONTENT_MAX },
  media: [
    {
      id: { type: String },
      type: { type: String }, // mime, e.g. image/png, video/mp4
      fileId: { type: mongoose.Schema.Types.ObjectId },
      size: { type: Number },
    },
  ],
  status: { type: String, enum: ["draft", "published"], default: "published" },
  publishAt: { type: Date, default: null },
  tags: { type: [String], default: [] },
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
postSchema.index({ title: "text", content: "text" });
const Post = mongoose.model("Post", postSchema);

// === Routes ===

// List posts (public)
app.get("/api/posts", async (req, res) => {
  try {
    const query = {};
    if (req.query.category && CATEGORIES.includes(req.query.category)) {
      query.category = req.query.category;
    }
    if (typeof req.query.tag === "string" && req.query.tag.trim()) {
      query.tags = normalizeTag(req.query.tag);
    }
    const q =
      typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const isSearch = q.length > 0;
    if (isSearch) query.$text = { $search: q };

    // The admin panel passes ?status=all (with a valid token) to manage drafts and
    // scheduled posts. Every other caller — including a logged-in admin on the public
    // board — only ever sees published, due posts.
    if (!(req.query.status === "all" && tokenValid(req))) {
      Object.assign(query, publicFilter());
    }

    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || LIST_PAGE_DEFAULT, 1),
      LIST_PAGE_MAX,
    );
    // Cursor pagination by createdAt for the default chronological feed. Search
    // results are ranked by text score, so they page by a capped `offset` instead.
    const offset = isSearch
      ? Math.min(Math.max(parseInt(req.query.offset, 10) || 0, 0), SEARCH_OFFSET_MAX)
      : 0;
    if (!isSearch && req.query.before) {
      const before = new Date(req.query.before);
      if (!isNaN(before.getTime())) query.createdAt = { $lt: before };
    }

    // Project only the media fields the list needs — the first item's id/type/fileId
    // for a thumbnail — and never the full media array (nor any legacy inline base64
    // `data` on un-migrated docs). Keeps list payloads and DB reads small as posts grow.
    const projection =
      "postId title category content media.id media.type media.fileId status publishAt tags skullCount reactions viewCount createdAt updatedAt";
    let cursor = Post.find(query, projection);
    if (isSearch) {
      cursor = cursor
        .select({ score: { $meta: "textScore" } })
        // Break score ties to keep offset pages stable.
        .sort({ score: { $meta: "textScore" }, createdAt: -1, _id: -1 });
    } else {
      cursor = cursor.sort({ createdAt: -1 });
    }
    // Fetch one extra to detect whether another page exists.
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
        ? new Date(last.createdAt).toISOString()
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
    res.status(500).json({ error: "server error" });
  }
});

// Per-category totals of publicly visible posts, for the board's category tabs.
// Public like the list endpoint: drafts and not-yet-due scheduled posts never
// count, and a token doesn't elevate the view.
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

// Get single post. Drafts and not-yet-due scheduled posts 404 for the public but are
// returned to the authed admin (for preview/edit). Counts a view for anonymous readers
// of visible posts only — skip when an Authorization header is present so the owner's
// own loads/edits don't inflate it, and never count a non-public post.
// Responds with the post plus its `prev` / `next` neighbours (see findNeighbours) for
// the older/newer cards under the article.
app.get("/api/posts/:id", validatePostId, async (req, res) => {
  try {
    const post = await Post.findOne({ postId: req.params.id });
    if (!post) return res.status(404).json({ error: "not found" });
    if (!isPubliclyVisible(post) && !tokenValid(req)) {
      return res.status(404).json({ error: "not found" });
    }
    if (!req.headers.authorization && isPubliclyVisible(post)) {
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

// React to a post (public, rate-limited)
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
      res.json({
        reactions: normalizeReactions(post.reactions, post.skullCount),
      });
    } catch (err) {
      console.error("React error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// Validate the publishing controls on a write request. Returns { valid:false, error }
// or { valid:true, status?, publishAt? } where an undefined field means "not supplied".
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

// Create post (auth required)
app.post("/api/posts", requireAuth, writeLimiter, async (req, res) => {
  try {
    const { title, category, content, media } = req.body;
    if (
      !title ||
      typeof title !== "string" ||
      title.length > 200 ||
      !title.trim()
    ) {
      return res.status(400).json({ error: "title required (max 200 chars)" });
    }
    if (!content || typeof content !== "string") {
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
      category: category || "note",
      content,
      media: storedMedia,
      status: pub.status || "published",
      publishAt: pub.publishAt ?? null,
      tags,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    res.status(201).json({ post: serializePostForDetail(post) });
  } catch (err) {
    console.error("Create post error:", err.message);
    res.status(500).json({ error: "server error" });
  }
});

// Update post (auth required)
app.put(
  "/api/posts/:id",
  requireAuth,
  validatePostId,
  writeLimiter,
  async (req, res) => {
    try {
      const { title, category, content, media } = req.body;
      const update = { updatedAt: new Date() };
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
      let removedFileIds = [];
      if (media !== undefined) {
        const mv = validateMedia(media);
        if (!mv.valid) return res.status(400).json({ error: mv.error });
        const current = await Post.findOne(
          { postId: req.params.id },
          "media",
        ).lean();
        if (!current) return res.status(404).json({ error: "not found" });
        // Files on the post that the incoming array no longer references are orphans.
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
        { postId: req.params.id },
        update,
        { new: true },
      );
      if (!post) return res.status(404).json({ error: "not found" });
      if (removedFileIds.length) await deleteMediaFiles(removedFileIds);
      res.json({ post: serializePostForDetail(post) });
    } catch (err) {
      console.error("Update post error:", err.message);
      res.status(500).json({ error: "server error" });
    }
  },
);

// Delete post (auth required)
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

// Auth check endpoint (for admin UI)
app.get("/api/auth/check", authLimiter, requireAuth, (req, res) => {
  res.json({ ok: true });
});

// === Tips ===
// Talks to Stripe over plain HTTPS (form-encoded, as their API expects) rather than
// pulling in the SDK — one dependency-free call each way. Card details never reach
// this server: the reader enters them on Stripe's hosted Checkout page.
const STRIPE_API = "https://api.stripe.com/v1";

// Where Stripe sends the payer back. Prefers the configured PUBLIC_URL; without one
// only a local dev host is trusted, so a spoofed Host can never reach a return link.
// Returns null when nothing trustworthy is available — callers must fail closed.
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

// Create a Checkout Session for a whitelisted amount and hand back its URL for the
// browser to navigate to. Success returns to #/tip/thanks with the session id, which
// the endpoint below verifies before the thank-you sheet is shown.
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
        // Managed Payments is on by default on newer accounts and would make Stripe
        // the merchant of record (and demand a product tax code). A tip to a personal
        // journal wants neither, so opt this request out.
        "managed_payments[enabled]": "false",
        // Card only. Keeps Stripe's page to the card fields the design specifies
        // instead of offering Klarna/BNPL financing on a $3 tip.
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

// Verify a returning reader actually paid. Deliberately returns nothing but the
// outcome and the amount — no customer details, no echo of the session.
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

// RSS feed (public). Latest posts as plain-text excerpts linking back to each post.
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

// Fallback: serve index.html (via serveIndex so nonce + categories injection apply to deep links)
app.get("*", (req, res, next) => {
  // Only app routes get the shell; unknown API paths and asset-like paths (/js/x.js)
  // must 404 rather than answer 200 with HTML.
  if (req.path.startsWith("/api/")) return res.status(404).json({ error: "not found" });
  if (path.extname(req.path)) return res.status(404).type("text/plain").send("not found");
  serveIndex(req, res, next);
});

app.listen(PORT, () => {
  console.log(`Sanctum running on http://localhost:${PORT}`);
});
