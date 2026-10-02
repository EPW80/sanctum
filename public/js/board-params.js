import { CATEGORIES } from "./config.js";

// The board's filter state lives in the URL hash (#/?q=…&category=…) so a search
// or category view is shareable and bookmarkable. These two helpers translate
// between the hash and { q, category }.
export function parseBoardParams(hash) {
  const qi = hash.indexOf("?");
  const sp = new URLSearchParams(qi >= 0 ? hash.slice(qi + 1) : "");
  const category = sp.get("category");
  return {
    q: sp.get("q") || "",
    category: category && CATEGORIES.includes(category) ? category : null,
    tag: sp.get("tag") || null,
  };
}
export function boardHash(q, category, tag) {
  const sp = new URLSearchParams();
  if (category) sp.set("category", category);
  if (tag) sp.set("tag", tag);
  if (q) sp.set("q", q);
  const s = sp.toString();
  return s ? `#/?${s}` : "#/";
}
