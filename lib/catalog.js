// Shared read filters for paginated lists and public collection summaries.
function catalogFilter(params, categories, visibility, normalizeTag) {
  const query = { ...visibility };
  if (params.hasAudio === "true") query.media = { $elemMatch: { type: /^audio\//i } };
  if (categories.includes(params.category)) query.category = params.category;
  if (typeof params.tag === "string" && params.tag.trim()) query.tags = normalizeTag(params.tag);
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  if (q) query.$text = { $search: q };
  if (params.year !== undefined && params.year !== "") {
    if (typeof params.year !== "string" || !/^[1-9]\d{3}$/.test(params.year) || +params.year > 9998) {
      const error = new Error("invalid year"); error.status = 400; throw error;
    }
    query.createdAt = { $gte: new Date(`${params.year}-01-01T00:00:00Z`), $lt: new Date(`${+params.year + 1}-01-01T00:00:00Z`) };
  }
  return query;
}

async function catalogSummary(Post, params, categories, visibility, normalizeTag) {
  const filter = (omit) => catalogFilter({ ...params, [omit]: undefined }, categories, visibility, normalizeTag);
  const [totals, years, categoryRows] = await Promise.all([
    Post.aggregate([
      { $match: catalogFilter(params, categories, visibility, normalizeTag) },
      { $project: { audio: { $filter: { input: { $ifNull: ["$media", []] }, as: "m", cond: { $regexMatch: { input: { $ifNull: ["$$m.type", ""] }, regex: /^audio\//i } } } } } },
      { $project: {
        knownDurationSec: { $sum: { $map: { input: "$audio", as: "a", in: { $cond: [{ $and: [{ $isNumber: "$$a.duration" }, { $gte: ["$$a.duration", 0] }] }, "$$a.duration", 0] } } } },
        unknownDurationCount: { $size: { $filter: { input: "$audio", as: "a", cond: { $not: [{ $and: [{ $isNumber: "$$a.duration" }, { $gte: ["$$a.duration", 0] }] }] } } } },
      } },
      { $group: { _id: null, total: { $sum: 1 }, knownDurationSec: { $sum: "$knownDurationSec" }, unknownDurationCount: { $sum: "$unknownDurationCount" } } },
    ]),
    Post.aggregate([{ $match: filter("year") }, { $group: { _id: { $year: "$createdAt" }, count: { $sum: 1 } } }, { $sort: { _id: -1 } }]),
    Post.aggregate([{ $match: filter("category") }, { $group: { _id: "$category", count: { $sum: 1 } } }]),
  ]);
  const { _id, ...total } = totals[0] || { total: 0, knownDurationSec: 0, unknownDurationCount: 0 };
  return { ...total, years: years.map((r) => ({ year: r._id, count: r.count })), categories: Object.fromEntries(categoryRows.map((r) => [r._id, r.count])) };
}
module.exports = { catalogFilter, catalogSummary };
