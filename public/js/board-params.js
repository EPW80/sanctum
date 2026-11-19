// The board's filter state lives in the URL hash (#/?q=…&category=…) so a search
// or category view is shareable and bookmarkable. These two helpers translate
// between the hash and { q, category }.
export function parseBoardParams(hash, categories) {
  const qi = hash.indexOf("?");
  const sp = new URLSearchParams(qi >= 0 ? hash.slice(qi + 1) : "");
  const category = sp.get("category");
  return {
    q: sp.get("q") || "",
    category: category && categories.includes(category) ? category : null,
    tag: sp.get("tag") || null,
  };
}
// "#/post/<id>" → "<id>". Shared links pick up junk the app never writes (a
// trailing slash, a ?query, percent-encoding), and passing that through makes the
// API reject the id, so keep only the first path segment, decoded.
export function postIdFromHash(hash) {
  const raw = hash.replace(/^#\/post\//, "").split(/[?#]/)[0];
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    // malformed %-escape: keep the raw text and let the server reject it
  }
  return id.split("/")[0].trim();
}
export function boardHash(q, category, tag, year = null) {
  const sp = new URLSearchParams();
  if (year) sp.set("year", String(year));
  if (category) sp.set("category", category);
  if (tag) sp.set("tag", tag);
  if (q) sp.set("q", q);
  const s = sp.toString();
  return s ? `#/archive?${s}` : "#/archive";
}

export function parseCatalogParams(hash) {
  const params = new URLSearchParams(hash.split("?")[1] || "");
  const year = params.get("year");
  return { year: /^[1-9]\d{3}$/.test(year || "") && +year <= 9998 ? year : null, sort: params.get("sort") === "oldest" ? "oldest" : "newest" };
}
