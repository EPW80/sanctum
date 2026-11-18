const mongoose = require("mongoose");
const { isIP } = require("node:net");

const DAY_MS = 86400000;
const enabled = process.env.ANALYTICS_ENABLED !== "false";
const utcDay = (now = new Date()) => new Date(now.toISOString().slice(0, 10));

function makeModel(name, dimensions) {
  const schema = new mongoose.Schema({
    day: { type: Date, required: true },
    ...Object.fromEntries(dimensions.map((key) => [key, { type: String, required: true }])),
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  }, { bufferCommands: false });
  schema.index(Object.fromEntries(["day", ...dimensions].map((key) => [key, 1])), { unique: true });
  schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  return mongoose.model(name, schema);
}

const Traffic = makeModel("AnalyticsTraffic", ["page", "source"]);
const Reactions = makeModel("AnalyticsReaction", ["postId", "type"]);

function normalizeSource(value, ownHostname) {
  if (value === undefined || value === "") return "direct / internal";
  if (typeof value !== "string" || value.length > 253 || !/^[a-z0-9.-]+$/i.test(value)) {
    throw new Error("invalid referrer hostname");
  }
  const hostname = value.toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname.split(".").some((part) => !part || part.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part))) {
    throw new Error("invalid referrer hostname");
  }
  if (isIP(hostname)) return "direct / internal";
  return hostname === ownHostname.toLowerCase().replace(/\.$/, "") ? "direct / internal" : hostname;
}

async function increment(Model, dimensions, now = new Date()) {
  const day = utcDay(now);
  const key = { day, ...dimensions };
  const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(+day + 90 * DAY_MS) } };
  try {
    await Model.updateOne(key, update, { upsert: true, maxTimeMS: 2000 });
  } catch (err) {
    // Two initial upserts can race on the unique key. Retry the increment only.
    if (err.code !== 11000) throw err;
    await Model.updateOne(key, { $inc: { count: 1 } }, { maxTimeMS: 2000 });
  }
}

// Models whose indexes have already been ensured. `Model.init()` is a startup
// operation, not something to await on every pageview; after the first success
// per model, later writes skip it and go straight to the atomic increment.
const initialized = new WeakSet();

async function record(Model, dimensions) {
  if (!enabled) return;
  try {
    if (typeof Model.init === "function" && !initialized.has(Model)) {
      await Model.init();
      initialized.add(Model);
    }
    await increment(Model, dimensions);
  } catch {
    console.error("Analytics aggregate write failed");
  }
}

function range(days, now = new Date()) {
  const end = new Date(+utcDay(now) + DAY_MS);
  return { start: new Date(+end - days * DAY_MS), end, now };
}

async function summary(days, Post, publicFilter, reactionKeys, now = new Date()) {
  const { start, end } = range(days, now);
  const match = { day: { $gte: start, $lt: end }, expiresAt: { $gt: now } };
  const group = (Model, field, limit) => Model.aggregate([
    { $match: match }, { $group: { _id: `$${field}`, count: { $sum: "$count" } } },
    { $sort: { count: -1, _id: 1 } }, ...(limit ? [{ $limit: limit }] : []),
  ]);
  const [trafficDays, reactionDays, pages, sources, types] = await Promise.all([
    group(Traffic, "day"), group(Reactions, "day"),
    Traffic.aggregate([{ $match: { ...match, page: { $ne: "board" } } },
      { $group: { _id: "$page", count: { $sum: "$count" } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 10 }]),
    group(Traffic, "source", 10), group(Reactions, "type"),
  ]);
  const posts = await Post.find({ postId: { $in: pages.map((p) => p._id) }, ...publicFilter() }).select("postId title").lean();
  const titles = new Map(posts.map((p) => [p.postId, p.title]));
  const trafficMap = new Map(trafficDays.map((row) => [row._id.toISOString().slice(0, 10), row.count]));
  const reactionMap = new Map(reactionDays.map((row) => [row._id.toISOString().slice(0, 10), row.count]));
  return {
    enabled: true, days, timezone: "UTC", start: start.toISOString(), end: end.toISOString(),
    totals: { pageviews: trafficDays.reduce((n, r) => n + r.count, 0), reactions: reactionDays.reduce((n, r) => n + r.count, 0) },
    daily: Array.from({ length: days }, (_, i) => {
      const date = new Date(+start + i * DAY_MS).toISOString().slice(0, 10);
      return { date, pageviews: trafficMap.get(date) || 0, reactions: reactionMap.get(date) || 0 };
    }),
    topPosts: pages.map((p) => ({ postId: p._id, title: titles.get(p._id) || "Unavailable post", pageviews: p.count })),
    sources: sources.map((r) => ({ source: r._id, pageviews: r.count })),
    reactions: Object.fromEntries([...reactionKeys].map((key) => [key, types.find((r) => r._id === key)?.count || 0])),
  };
}

module.exports = { enabled, Traffic, Reactions, normalizeSource, increment, record, range, summary };
