// === Utils ===
// Pure equivalent of setting textContent and reading innerHTML: escapes & < > and
// U+00A0 only. Quotes are NOT escaped, so don't use this in unquoted attributes.
export function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\u00a0/g, "&nbsp;");
}

// For values placed inside a quoted HTML attribute: escHtml plus both quote
// characters, so a value can never close the attribute and inject another.
export function escAttr(s) {
  return escHtml(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export const formatDate = (ts) =>
  new Date(ts).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
export const formatDateTime = (ts) =>
  new Date(ts).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
// Derived publishing state. A post is a draft, scheduled (published with a future
// publishAt), or published. Missing status (legacy posts) reads as published.
export function postPublishState(p) {
  if (p.status === "draft") return "draft";
  if (p.publishAt && new Date(p.publishAt) > new Date())
    return "scheduled";
  return "published";
}
export function toLocalDatetimeValue(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const genId = (prefix) =>
  `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

// "#rrggbb" (as read from a CSS custom property, possibly padded with spaces) →
// {r,g,b}. Anything else falls back to white so a missing token never throws.
export function hexToRgb(h) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec((h || "").trim());
  return m
    ? { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) }
    : { r: 255, g: 255, b: 255 };
}

// Message for a failed API call: the server's own `error` when it sent JSON,
// otherwise a readable fallback keyed on the status.
export function apiErrorMessage(status, data) {
  if (data && typeof data.error === "string" && data.error) return data.error;
  if (status === 413) return "upload too large";
  if (status === 404) return "not found";
  if (status === 429) return "too many requests — try again shortly";
  return `request failed (${status})`;
}

// Plain-text excerpt cut at a word boundary, with an ellipsis when shortened.
export function excerpt(text, max = 180) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const sp = cut.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : s.slice(0, max)).replace(/[\s.,;:!?-]+$/, "")}…`;
}

export function readingTime(text) {
  const words = (text || "").trim().split(/\s+/).filter(Boolean).length;
  return `${Math.max(1, Math.round(words / 200))} min read`;
}

// Seconds → "m:ss" (or "h:mm:ss" past an hour) for the audio card's duration and
// position. Missing, unknown, infinite or negative durations read as "--:--", so a
// track whose metadata never loads still shows a sane placeholder.
export function clockTime(seconds) {
  if (seconds === null || seconds === undefined || seconds === "") return "--:--";
  const s = Number(seconds);
  if (!isFinite(s) || s < 0) return "--:--";
  const total = Math.floor(s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

// Group posts under lowercase month labels ("september 2026"), in the order the
// months first appear, keeping each group's posts in input order. Pure over the
// whole list, so re-running it after "load more" appends a page merges new posts
// into the last heading when they're from the same month (and folds relevance-
// sorted search results back together too). Posts without a usable createdAt are
// skipped rather than dropped into a bogus heading.
export function groupByMonth(posts) {
  const groups = [];
  const byKey = new Map();
  for (const p of posts || []) {
    const d = new Date(p && p.createdAt);
    if (isNaN(d.getTime())) continue;
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}`;
    let g = byKey.get(key);
    if (!g) {
      g = {
        month: d
          .toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
          .toLowerCase(),
        posts: [],
      };
      byKey.set(key, g);
      groups.push(g);
    }
    g.posts.push(p);
  }
  return groups;
}

export function mediaTypeHtml(type, src, context) {
  if (!type) return "";
  const full = context === "full";
  if (type.startsWith("image/"))
    return `<img src="${escAttr(src)}" alt=""${context === "thumb" ? ' class="post-thumb" loading="lazy"' : ""} />`;
  if (type.startsWith("audio/"))
    return full
      ? `<audio controls src="${escAttr(src)}"></audio>`
      : `<div class="media-type-icon">♪</div>`;
  if (type.startsWith("video/"))
    return full
      ? `<video controls preload="metadata" src="${escAttr(src)}"></video>`
      : `<div class="media-type-icon">▶</div>`;
  return "";
}
